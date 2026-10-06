"""A workout in progress ("live"): one WorkoutSession per participant with
finished_at NULL, sharing joint_id when several people train together. The state
lives only in the database, so a closed Mini App or a restart loses nothing."""
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.db.models import KIND_STRENGTH, SessionExercise, WorkoutSession, WorkoutSet, WorkoutTemplate
from bot.db.queries import FINISHED, load_session
from bot.timefmt import moscow_date


class LiveError(Exception):
    """A request that conflicts with the current state (HTTP 409)."""

    def __init__(self, message: str, **details) -> None:
        super().__init__(message)
        self.message, self.details = message, details


def _with_relations(stmt):
    return stmt.options(
        selectinload(WorkoutSession.sets),
        selectinload(WorkoutSession.exercise_list),
        selectinload(WorkoutSession.user),
    )


async def find_unfinished(session: AsyncSession, user_ids: list[int], creator_id: int) -> WorkoutSession | None:
    """An unfinished session of any of these people, or one started by the creator."""
    result = await session.execute(
        select(WorkoutSession)
        .where(
            WorkoutSession.finished_at.is_(None),
            or_(WorkoutSession.user_id.in_(user_ids), WorkoutSession.created_by == creator_id),
        )
        .order_by(WorkoutSession.started_at.desc(), WorkoutSession.id.desc())
        .limit(1)
    )
    return result.scalar_one_or_none()


async def live_group(session: AsyncSession, user_id: int) -> list[WorkoutSession]:
    """The user's workout in progress (theirs or one they started for others) with every
    participant's session; [] if none."""
    first = await find_unfinished(session, [user_id], user_id)
    if first is None:
        return []
    stmt = select(WorkoutSession).where(WorkoutSession.finished_at.is_(None))
    stmt = stmt.where(WorkoutSession.joint_id == first.joint_id) if first.joint_id else stmt.where(WorkoutSession.id == first.id)
    result = await session.execute(_with_relations(stmt.order_by(WorkoutSession.id)))
    return list(result.scalars().all())


@dataclass
class Source:
    """What a participant starts from: the exercises in order and the plan they belong to."""
    owner_id: int
    exercises: list[str]
    plan_id: int | None


async def source_from_session(session: AsyncSession, session_id: int) -> Source | None:
    """A previous workout: its exercises, and its plan if it was started from one."""
    ws = await load_session(session, session_id)
    if ws is None:
        return None
    return Source(ws.user_id, [se.exercise for se in ws.exercise_list], ws.plan_id)


async def source_from_plan(session: AsyncSession, plan_id: int) -> Source | None:
    result = await session.execute(
        select(WorkoutTemplate).where(WorkoutTemplate.id == plan_id).options(selectinload(WorkoutTemplate.exercises))
    )
    plan = result.scalar_one_or_none()
    if plan is None:
        return None
    return Source(plan.user_id, [ex.name for ex in plan.exercises], plan.id)


async def start_live(
    session: AsyncSession, creator_id: int, participants: list[int], sources: dict[int, Source]
) -> list[WorkoutSession]:
    """One unfinished session per participant with the exercise list and plan of their own
    source; a participant without one starts with an empty list."""
    joint_id = str(uuid.uuid4()) if len(participants) > 1 else None
    now = datetime.utcnow()
    created = []
    for user_id in participants:
        source = sources.get(user_id)
        names = list(dict.fromkeys(source.exercises)) if source else []
        ws = WorkoutSession(
            user_id=user_id, started_at=now, finished_at=None, joint_id=joint_id, created_by=creator_id,
            plan_id=source.plan_id if source else None,
            sets=[], exercise_list=[SessionExercise(exercise=name, order=i) for i, name in enumerate(names, start=1)],
        )
        session.add(ws)
        created.append(ws)
    await session.flush()
    ids = [ws.id for ws in created]
    result = await session.execute(_with_relations(select(WorkoutSession).where(WorkoutSession.id.in_(ids)).order_by(WorkoutSession.id)))
    return list(result.scalars().all())


async def record_note_workout(
    session: AsyncSession, creator_id: int, participants: list[int], kind: str, notes: str
) -> list[WorkoutSession]:
    """Boxing or another workout written as a note: one finished session per participant,
    no sets, the text in notes, a shared joint_id when several people trained together."""
    joint_id = str(uuid.uuid4()) if len(participants) > 1 else None
    now = datetime.utcnow()
    created = [
        WorkoutSession(
            user_id=user_id, started_at=now, finished_at=now, notes=notes, kind=kind,
            joint_id=joint_id, created_by=creator_id, sets=[], exercise_list=[],
        )
        for user_id in participants
    ]
    session.add_all(created)
    await session.flush()
    return created


def add_exercise(ws: WorkoutSession, name: str) -> SessionExercise:
    """Append the exercise to the session's list (no-op if it is already there)."""
    for se in ws.exercise_list:
        if se.exercise == name:
            return se
    se = SessionExercise(exercise=name, order=max((e.order for e in ws.exercise_list), default=0) + 1)
    ws.exercise_list.append(se)
    return se


def reorder_exercises(ws: WorkoutSession, names: list[str]) -> None:
    """New order; exercises left out are removed, but only if they have no sets."""
    if len(set(names)) != len(names):
        raise ValueError("duplicate exercises in the list")
    listed = {se.exercise: se for se in ws.exercise_list}
    unknown = [n for n in names if n not in listed]
    if unknown:
        raise ValueError(f"not in this workout: {', '.join(unknown)}")
    removed = [n for n in listed if n not in names]
    with_sets = [n for n in removed if any(s.exercise == n for s in ws.sets)]
    if with_sets:
        raise LiveError("Exercise has sets; delete them first", exercises=with_sets)
    ws.exercise_list[:] = [listed[n] for n in names]
    for order, name in enumerate(names, start=1):
        listed[name].order = order


def remove_exercise(ws: WorkoutSession, name: str) -> int:
    """«Убрать упражнение», confirmed in the app: the exercise goes together with its
    recorded sets. Returns how many sets went; KeyError if it is not in the session."""
    se = next((e for e in ws.exercise_list if e.exercise == name), None)
    if se is None:
        raise KeyError(name)
    sets = [s for s in ws.sets if s.exercise == name]
    ws.exercise_list.remove(se)
    for s in sets:
        ws.sets.remove(s)
    for order, rest in enumerate(sorted(ws.exercise_list, key=lambda e: (e.order, e.id or 0)), start=1):
        rest.order = order
    return len(sets)


async def delete_unfinished(session: AsyncSession, sessions: list[WorkoutSession]) -> list[int]:
    """«Удалить тренировку»: the sessions go with their sets and exercise lists, as if the
    workout had never been started. A finished session is never deleted here."""
    deleted = []
    for ws in sessions:
        if ws.finished_at is None:
            deleted.append(ws.id)
            await session.delete(ws)
    await session.flush()
    return deleted


async def record_set(session: AsyncSession, ws: WorkoutSession, values: dict) -> tuple[WorkoutSet, bool]:
    """Save a set; a repeated request with the same client_uid returns the stored set.
    Returns (set, created)."""
    session_id = ws.id  # read before a possible rollback expires `ws`
    existing = await _set_by_uid(session, values["client_uid"])
    if existing is not None:
        return _same_session(existing, session_id), False
    add_exercise(ws, values["exercise"])
    new = WorkoutSet(**values)
    ws.sets.append(new)
    try:
        await session.flush()
    except IntegrityError:
        # The same client_uid was saved by a parallel request (the client retried).
        await session.rollback()
        existing = await _set_by_uid(session, values["client_uid"])
        if existing is None:
            raise
        return _same_session(existing, session_id), False
    return new, True


async def _set_by_uid(session: AsyncSession, client_uid: str) -> WorkoutSet | None:
    return (await session.execute(select(WorkoutSet).where(WorkoutSet.client_uid == client_uid))).scalar_one_or_none()


def _same_session(existing: WorkoutSet, session_id: int) -> WorkoutSet:
    if existing.session_id != session_id:
        raise LiveError("client_uid is already used by another workout", set_id=existing.id)
    return existing


async def last_sets(session: AsyncSession, user_id: int, exercise: str) -> dict | None:
    """The person's sets of this exercise in the last finished session that has it."""
    last = (
        await session.execute(
            select(WorkoutSession.id, WorkoutSession.started_at)
            .join(WorkoutSet, WorkoutSet.session_id == WorkoutSession.id)
            .where(WorkoutSession.user_id == user_id, FINISHED, WorkoutSet.exercise == exercise)
            .order_by(WorkoutSession.started_at.desc(), WorkoutSession.id.desc())
            .limit(1)
        )
    ).first()
    if last is None:
        return None
    sets = (
        await session.execute(
            select(WorkoutSet)
            .where(WorkoutSet.session_id == last.id, WorkoutSet.exercise == exercise)
            .order_by(WorkoutSet.set_no, WorkoutSet.id)
        )
    ).scalars().all()
    return {
        "date": moscow_date(last.started_at).isoformat(),
        "sets": [
            {"weight_kg": s.weight_kg, "per_side": s.per_side, "reps": s.reps, "side": s.side, "warmup": s.warmup}
            for s in sets
        ],
    }


async def last_tops(session: AsyncSession, user_id: int) -> list[dict]:
    """For every exercise the person has done: the heaviest set of the last finished
    workout that has it — «прошлый раз 110 × 6». A weight entered per side counts twice;
    warm-up sets only when nothing else was done."""
    rows = (
        await session.execute(
            select(WorkoutSet, WorkoutSession.started_at)
            .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
            .where(WorkoutSession.user_id == user_id, FINISHED)
            .order_by(WorkoutSession.started_at.desc(), WorkoutSession.id.desc())
        )
    ).all()
    last_session: dict[str, int] = {}
    tops: dict[str, tuple] = {}
    for s, started_at in rows:
        if last_session.setdefault(s.exercise, s.session_id) != s.session_id:
            continue
        weight = s.weight_kg * 2 if s.per_side else s.weight_kg
        candidate = (not s.warmup, weight, s.reps, started_at)
        if s.exercise not in tops or candidate[:3] > tops[s.exercise][:3]:
            tops[s.exercise] = candidate
    return [
        {"exercise": name, "date": moscow_date(started_at).isoformat(), "weight_kg": weight, "reps": reps}
        for name, (_, weight, reps, started_at) in sorted(tops.items())
    ]


async def finish(session: AsyncSession, sessions: list[WorkoutSession]) -> tuple[list[int], list[int]]:
    """Finish the sessions; strength ones without a single set are deleted (a note workout
    such as boxing has no sets by design). Returns (finished, deleted) ids."""
    now = datetime.utcnow()
    finished, deleted = [], []
    for ws in sessions:
        if ws.sets or ws.kind != KIND_STRENGTH:
            ws.finished_at = now
            finished.append(ws.id)
        else:
            deleted.append(ws.id)
            await session.delete(ws)
    await session.flush()
    return finished, deleted
