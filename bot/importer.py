"""Import of past workouts and body weight from the external analysis base: the trainer sends
the bot trena-import-*.json with the caption /import. The reverse of the export, once per
person and period, so that the app has its history from the first day: streak, «прошлый раз»,
records, the weight chart.

Nothing is overwritten. A day on which the person already has a workout in the bot (of any
kind) is skipped whole, as is a day with a body weight entry: what was entered in the bot wins.
Set keys are derived from the person, day, exercise, set and side, so sending the same file
twice adds nothing."""
import json
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db.models import BodyWeightEntry, SessionExercise, User, WorkoutSession, WorkoutSet
from bot.timefmt import MSK, moscow_date

IMPORT_FORMAT = "trena-import"
IMPORT_VERSION = 1
MAX_BYTES = 5 * 1024 * 1024
DEFAULT_START = time(18, 0)
DEFAULT_MINUTES = 90
_KEYS = uuid.UUID("6f0f3c1e-5b7a-4d55-9a4e-1c2b3d4e5f60")


class ImportFileError(ValueError):
    """The file is not an import or is broken: nothing was written."""


@dataclass
class PersonResult:
    who: str
    found: bool = True
    workouts: int = 0
    sets: int = 0
    weights: int = 0
    skipped_days: list[str] = field(default_factory=list)
    skipped_weights: int = 0


def _utc(day: date, at: time) -> datetime:
    return datetime.combine(day, at, MSK).astimezone(timezone.utc).replace(tzinfo=None)


def _time(value: str | None, default: time) -> time:
    if not value:
        return default
    hours, minutes = value.split(":")
    return time(int(hours), int(minutes))


def parse(raw: bytes) -> dict:
    if len(raw) > MAX_BYTES:
        raise ImportFileError("файл больше 5 МБ")
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ImportFileError(f"не JSON: {e}") from e
    if not isinstance(data, dict) or data.get("format") != IMPORT_FORMAT:
        raise ImportFileError(f"это не {IMPORT_FORMAT}")
    if data.get("version") != IMPORT_VERSION:
        raise ImportFileError(f"версия {data.get('version')}, бот понимает {IMPORT_VERSION}")
    if not isinstance(data.get("people"), list):
        raise ImportFileError("нет списка people")
    return data


async def _find_user(session: AsyncSession, person: dict) -> User | None:
    if person.get("tg_id"):
        return await session.get(User, int(person["tg_id"]))
    username = (person.get("username") or "").lstrip("@")
    if username:
        found = await session.scalars(select(User).where(User.username.ilike(username)))
        return found.first()
    return None


async def _days_with(session: AsyncSession, model, column, user_id: int) -> set[date]:
    rows = await session.scalars(select(column).where(model.user_id == user_id))
    return {moscow_date(dt) for dt in rows}


async def run_import(session: AsyncSession, data: dict, trainer_id: int) -> list[PersonResult]:
    """Writes everything that is new and commits once; a broken entry stops the whole import."""
    results = []
    for person in data["people"]:
        who = person.get("who") or person.get("username") or str(person.get("tg_id"))
        result = PersonResult(who=who)
        results.append(result)
        user = await _find_user(session, person)
        if user is None:
            result.found = False
            continue
        try:
            await _import_person(session, user, person, trainer_id, result)
        except (KeyError, TypeError, ValueError) as e:
            await session.rollback()
            raise ImportFileError(f"{who}: неверная запись — {e}") from e
    await session.commit()
    return results


async def _import_person(session: AsyncSession, user: User, person: dict, trainer_id: int, result: PersonResult) -> None:
    busy = await _days_with(session, WorkoutSession, WorkoutSession.started_at, user.id)
    for workout in person.get("workouts", []):
        day = date.fromisoformat(workout["date"])
        if day in busy:
            result.skipped_days.append(day.isoformat())
            continue
        start = _utc(day, _time(workout.get("start"), DEFAULT_START))
        end = _utc(day, _time(workout["end"], DEFAULT_START)) if workout.get("end") else start + timedelta(minutes=DEFAULT_MINUTES)
        if end <= start:
            end = start + timedelta(minutes=DEFAULT_MINUTES)
        ws = WorkoutSession(user_id=user.id, started_at=start, finished_at=end, created_by=trainer_id)
        order: list[str] = []
        for s in workout["sets"]:
            name = str(s["exercise"]).strip()
            if name not in order:
                order.append(name)
            side = s.get("side")
            if side not in (None, "R", "L"):
                raise ValueError(f"сторона {side!r}")
            key = f"{user.id}|{day}|{name}|{s['set']}|{side or ''}"
            ws.sets.append(WorkoutSet(
                exercise=name,
                set_no=int(s["set"]),
                weight_kg=float(s["weight"]),
                reps=int(s["reps"]),
                side=side,
                rpe=float(s["rpe"]) if s.get("rpe") not in (None, "") else None,
                client_uid=str(uuid.uuid5(_KEYS, key)),
                created_at=start,
            ))
        ws.exercise_list = [SessionExercise(exercise=n, order=k) for k, n in enumerate(order, start=1)]
        session.add(ws)
        busy.add(day)
        result.workouts += 1
        result.sets += len(ws.sets)

    weighed = await _days_with(session, BodyWeightEntry, BodyWeightEntry.logged_at, user.id)
    for entry in person.get("weights", []):
        day = date.fromisoformat(entry["date"])
        kg = float(entry["kg"])
        if not 20 <= kg <= 300:
            raise ValueError(f"вес {kg} за {day}")
        if day in weighed:
            result.skipped_weights += 1
            continue
        session.add(BodyWeightEntry(user_id=user.id, weight_kg=kg, logged_at=_utc(day, time(7, 0))))
        weighed.add(day)
        result.weights += 1
    await session.flush()


def report(results: list[PersonResult]) -> str:
    lines = ["Импорт:"]
    for r in results:
        if not r.found:
            lines.append(f"{r.who} — нет в боте: пусть нажмёт /start, потом пришли файл ещё раз")
            continue
        line = f"{r.who} — тренировок {r.workouts}, подходов {r.sets}, замеров веса {r.weights}"
        if r.skipped_days:
            days = [d[8:10] + "." + d[5:7] for d in r.skipped_days]
            shown = ", ".join(days) if len(days) <= 5 else f"{len(days)}"
            line += f"; дней уже было в боте, пропущено: {shown}"
        if r.skipped_weights:
            line += f"; замеров уже было: {r.skipped_weights}"
        lines.append(line)
    return "\n".join(lines)
