"""Export for the external analysis base: trena-export-YYYY-MM-DD.zip with export.json.

This format is the only contract with the importer on the other side, which checks
it. Change it only together with `version` and by agreement. Values are raw: weight
as entered with per_side separately, rpe only when stated, no muscle groups."""
import io
import json
import zipfile
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.db.models import BodyWeightEntry, CustomExercise, User, WorkoutSession
from bot.db.queries import ordered_sets
from bot.timefmt import moscow_date, moscow_days_to_utc, utc_iso

EXPORT_FORMAT = "trena-export"
EXPORT_VERSION = 3  # v2: sessions[].kind; v3: sets[].effort and sets[].note
DEFAULT_DAYS = 14
MAX_DAYS = 3650


@dataclass
class ExportFile:
    filename: str
    content: bytes  # zip
    first_day: date
    last_day: date


async def build_export_data(session: AsyncSession, days: int, now: datetime | None = None) -> dict:
    """Everything whose Moscow date is within the last `days` days up to today:
    sessions by started_at (unfinished ones too), body weight by logged_at."""
    now = now or datetime.utcnow()
    last_day = moscow_date(now)
    first_day = last_day - timedelta(days=days)
    start, end = moscow_days_to_utc(first_day, last_day)

    sessions = (
        await session.execute(
            select(WorkoutSession)
            .where(WorkoutSession.started_at >= start, WorkoutSession.started_at < end)
            .options(selectinload(WorkoutSession.sets), selectinload(WorkoutSession.exercise_list))
            .order_by(WorkoutSession.started_at, WorkoutSession.id)
        )
    ).scalars().all()
    weights = (
        await session.execute(
            select(BodyWeightEntry)
            .where(BodyWeightEntry.logged_at >= start, BodyWeightEntry.logged_at < end)
            .order_by(BodyWeightEntry.logged_at, BodyWeightEntry.id)
        )
    ).scalars().all()
    custom = set((await session.execute(select(CustomExercise.name))).scalars().all())

    people_ids = {ws.user_id for ws in sessions} | {ws.created_by for ws in sessions if ws.created_by is not None}
    people_ids |= {w.user_id for w in weights}
    users = {
        u.id: u for u in (await session.execute(select(User).where(User.id.in_(people_ids)))).scalars().all()
    }

    sets, notes = [], []
    for ws in sessions:
        order = {se.exercise: se.order for se in ws.exercise_list}
        for s in ordered_sets(ws):
            sets.append({
                "id": s.id, "session_id": ws.id, "exercise": s.exercise, "custom": s.exercise in custom,
                "order": order.get(s.exercise), "set_no": s.set_no, "weight": s.weight_kg,
                "per_side": s.per_side, "reps": s.reps, "side": s.side, "warmup": s.warmup, "rpe": s.rpe,
                "effort": s.effort, "note": s.note,
                "created_at": utc_iso(s.created_at), "updated_at": utc_iso(s.updated_at),
            })
        for se in ws.exercise_list:
            if se.effort is not None or se.note is not None:
                notes.append({"session_id": ws.id, "exercise": se.exercise, "effort": se.effort, "note": se.note})

    return {
        "format": EXPORT_FORMAT,
        "version": EXPORT_VERSION,
        "generated_at": utc_iso(now),
        "from": first_day.isoformat(),
        "to": last_day.isoformat(),
        "people": [
            {"tg_id": uid, "name": users[uid].first_name if uid in users else None,
             "username": users[uid].username if uid in users else None}
            for uid in sorted(people_ids)
        ],
        "sessions": [
            {"id": ws.id, "tg_id": ws.user_id, "date": moscow_date(ws.started_at).isoformat(),
             "started_at": utc_iso(ws.started_at), "finished_at": utc_iso(ws.finished_at),
             "joint_id": ws.joint_id, "created_by": ws.created_by, "note": ws.notes, "kind": ws.kind}
            for ws in sessions
        ],
        "sets": sets,
        "exercise_notes": notes,
        "bodyweight": [
            {"id": w.id, "tg_id": w.user_id, "date": moscow_date(w.logged_at).isoformat(),
             "logged_at": utc_iso(w.logged_at), "weight": w.weight_kg}
            for w in weights
        ],
        "food": [],
        "food_days": [],
    }


async def build_export(session: AsyncSession, days: int = DEFAULT_DAYS, now: datetime | None = None) -> ExportFile:
    data = await build_export_data(session, days, now)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("export.json", json.dumps(data, ensure_ascii=False, indent=2))
    return ExportFile(
        filename=f"trena-export-{data['to']}.zip",
        content=buffer.getvalue(),
        first_day=date.fromisoformat(data["from"]),
        last_day=date.fromisoformat(data["to"]),
    )


def export_caption(export: ExportFile) -> str:
    return f"Выгрузка: {export.first_day:%d.%m.%Y} — {export.last_day:%d.%m.%Y}"
