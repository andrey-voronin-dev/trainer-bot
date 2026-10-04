import datetime as dt
import json
import uuid
from datetime import datetime

from sqlalchemy import and_, case, delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.db.models import (
    Booking,
    BodyWeightEntry,
    SessionExercise,
    TemplateExercise,
    User,
    WorkoutSession,
    WorkoutSet,
    WorkoutTemplate,
)

# Numbers derived from sets: warm-up sets do not count, and a weight entered per side
# counts twice (both sides are lifted). Only finished sessions count: an unfinished
# one is a workout in progress.
EFFECTIVE_WEIGHT = case((WorkoutSet.per_side, WorkoutSet.weight_kg * 2), else_=WorkoutSet.weight_kg)
WORKING_SET = WorkoutSet.warmup.is_(False)
VOLUME = func.coalesce(func.sum(EFFECTIVE_WEIGHT * WorkoutSet.reps), 0.0)
FINISHED = WorkoutSession.finished_at.isnot(None)


def parse_favorites(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        return json.loads(raw)
    except Exception:
        return []


async def update_user_favorites(session: AsyncSession, user_id: int, exercises: list[str]) -> list[str]:
    user = await session.get(User, user_id)
    if user:
        user.favorite_exercises = json.dumps(exercises, ensure_ascii=False)
    return exercises


async def get_or_create_user(
    session: AsyncSession, user_id: int, username: str | None, first_name: str
) -> User:
    # Atomic upsert at DB level. Avoids race when multiple concurrent
    # requests fire at once on a first-visit user (each /api endpoint that
    # depends on get_current_user would otherwise INSERT in parallel and
    # all but one would crash on UNIQUE constraint).
    from sqlalchemy.dialects.sqlite import insert as sqlite_insert
    stmt = sqlite_insert(User).values(
        id=user_id, username=username, first_name=first_name
    ).on_conflict_do_nothing(index_elements=["id"])
    await session.execute(stmt)
    user = await session.get(User, user_id)
    if user is not None and (user.username != username or user.first_name != first_name):
        user.username = username
        user.first_name = first_name
    return user


async def create_finished_session(
    session: AsyncSession,
    user_id: int,
    notes: str | None,
    started_at: datetime,
    finished_at: datetime,
    exercises: list[dict],
) -> WorkoutSession:
    """Save a whole workout at once. Nothing is written until the workout is finished,
    so an abandoned or failed save leaves no unfinished session in the database.
    exercises: dicts with name, sets (count), reps, weight_kg -> one row per set."""
    ws = WorkoutSession(
        user_id=user_id, notes=notes, started_at=started_at, finished_at=finished_at,
        created_by=user_id, sets=[], exercise_list=[],
    )
    for ex in exercises:
        _append_sets(ws, ex["name"], ex["sets"], ex["reps"], ex["weight_kg"])
    session.add(ws)
    await session.flush()
    return ws


def new_client_uid() -> str:
    return str(uuid.uuid4())


def _ensure_exercise(ws: WorkoutSession, name: str) -> SessionExercise:
    """The session's SessionExercise for `name`, appended to the end if missing."""
    for se in ws.exercise_list:
        if se.exercise == name:
            return se
    se = SessionExercise(exercise=name, order=max((e.order for e in ws.exercise_list), default=0) + 1)
    ws.exercise_list.append(se)
    return se


def _append_sets(
    ws: WorkoutSession, name: str, count: int, reps: int, weight_kg: float,
    per_side: bool = False, side: str | None = None, warmup: bool = False,
) -> list[WorkoutSet]:
    _ensure_exercise(ws, name)
    last_no = max((s.set_no for s in ws.sets if s.exercise == name), default=0)
    new_sets = [
        WorkoutSet(
            exercise=name, set_no=last_no + i, weight_kg=weight_kg, per_side=per_side, reps=reps,
            side=side, warmup=warmup, client_uid=new_client_uid(),
        )
        for i in range(1, count + 1)
    ]
    ws.sets.extend(new_sets)
    return new_sets


async def log_bodyweight(
    session: AsyncSession, user_id: int, weight_kg: float
) -> BodyWeightEntry:
    entry = BodyWeightEntry(user_id=user_id, weight_kg=weight_kg, logged_at=datetime.utcnow())
    session.add(entry)
    await session.flush()
    return entry


async def delete_bodyweight_entry(session: AsyncSession, entry_id: int, user_id: int) -> None:
    entry = await session.get(BodyWeightEntry, entry_id)
    if entry is None or entry.user_id != user_id:
        raise ValueError("not_found")
    await session.delete(entry)


async def get_session_count(session: AsyncSession, user_id: int) -> int:
    result = await session.execute(
        select(func.count(WorkoutSession.id)).where(WorkoutSession.user_id == user_id, FINISHED)
    )
    return result.scalar_one()


async def get_recent_sessions(
    session: AsyncSession,
    user_id: int,
    limit: int = 5,
    offset: int = 0,
    date_local: dt.date | None = None,
    tz_offset_min: int = 0,
) -> list[WorkoutSession]:
    stmt = (
        select(WorkoutSession)
        .where(WorkoutSession.user_id == user_id, FINISHED)
        .options(selectinload(WorkoutSession.sets), selectinload(WorkoutSession.exercise_list))
        .order_by(WorkoutSession.started_at.desc())
    )
    if date_local is not None:
        utc_start = dt.datetime.combine(date_local, dt.time()) - dt.timedelta(minutes=tz_offset_min)
        utc_end = utc_start + dt.timedelta(days=1)
        stmt = stmt.where(
            WorkoutSession.started_at >= utc_start,
            WorkoutSession.started_at < utc_end,
        )
    else:
        stmt = stmt.limit(limit).offset(offset)
    result = await session.execute(stmt)
    return list(result.scalars().all())


async def get_exercise_prs(session: AsyncSession, user_id: int) -> list[dict]:
    stmt = (
        select(WorkoutSet.exercise, func.max(EFFECTIVE_WEIGHT).label("max_weight"))
        .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
        .where(WorkoutSession.user_id == user_id, FINISHED, WORKING_SET)
        .group_by(WorkoutSet.exercise)
        .order_by(func.max(EFFECTIVE_WEIGHT).desc())
    )
    result = await session.execute(stmt)
    return [
        {"name": row.exercise, "max_weight": float(row.max_weight)}
        for row in result
    ]


async def get_bodyweight_history(
    session: AsyncSession, user_id: int, limit: int = 10
) -> list[BodyWeightEntry]:
    result = await session.execute(
        select(BodyWeightEntry)
        .where(BodyWeightEntry.user_id == user_id)
        .order_by(BodyWeightEntry.logged_at.desc())
        .limit(limit)
    )
    return list(result.scalars().all())


async def count_recent_sessions(session: AsyncSession, user_id: int, offset: int = 0) -> bool:
    """Returns True if there are more sessions beyond the given offset."""
    result = await session.execute(
        select(func.count(WorkoutSession.id)).where(WorkoutSession.user_id == user_id, FINISHED)
    )
    total = result.scalar_one()
    return total > offset


async def get_global_stats(session: AsyncSession) -> dict:
    users_count = (await session.execute(select(func.count(User.id)))).scalar_one()
    sessions_count = (
        await session.execute(select(func.count(WorkoutSession.id)))
    ).scalar_one()
    finished_count = (
        await session.execute(
            select(func.count(WorkoutSession.id)).where(WorkoutSession.finished_at.isnot(None))
        )
    ).scalar_one()
    sets_count = (
        await session.execute(
            select(func.count(WorkoutSet.id))
            .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
            .where(FINISHED)
        )
    ).scalar_one()
    bw_count = (
        await session.execute(select(func.count(BodyWeightEntry.id)))
    ).scalar_one()
    total_volume = (
        await session.execute(
            select(VOLUME)
            .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
            .where(FINISHED, WORKING_SET)
        )
    ).scalar_one()
    return {
        "users": users_count,
        "sessions": sessions_count,
        "sessions_finished": finished_count,
        "sets": sets_count,
        "bodyweight_entries": bw_count,
        "total_volume_kg": float(total_volume or 0.0),
    }


async def get_bodyweight_series(
    session: AsyncSession, user_id: int, limit: int = 60
) -> list[BodyWeightEntry]:
    """The latest `limit` entries, oldest first (chart order)."""
    result = await session.execute(
        select(BodyWeightEntry)
        .where(BodyWeightEntry.user_id == user_id)
        .order_by(BodyWeightEntry.logged_at.desc(), BodyWeightEntry.id.desc())
        .limit(limit)
    )
    return list(reversed(result.scalars().all()))


async def get_exercise_progress(
    session: AsyncSession, user_id: int, exercise_name_prefix: str, limit: int = 30
) -> tuple[str | None, list[tuple[datetime, float]]]:
    """Return (resolved_name, rows). Matches by `name LIKE prefix || '%'`, an exact
    name match wins over longer names sharing the prefix ("Жим" vs "Жим лёжа").
    resolved_name is None if nothing matches. rows are the latest `limit` sessions,
    oldest first."""
    name_stmt = (
        select(WorkoutSet.exercise)
        .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            FINISHED,
            WORKING_SET,
            WorkoutSet.exercise.like(exercise_name_prefix + "%"),
        )
        .order_by((WorkoutSet.exercise == exercise_name_prefix).desc())
        .limit(1)
    )
    resolved = (await session.execute(name_stmt)).scalar_one_or_none()
    if resolved is None:
        return None, []

    stmt = (
        select(
            WorkoutSession.started_at,
            func.max(EFFECTIVE_WEIGHT).label("max_weight"),
        )
        .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            FINISHED,
            WORKING_SET,
            WorkoutSet.exercise == resolved,
        )
        .group_by(WorkoutSession.id)
        .order_by(WorkoutSession.started_at.desc())
        .limit(limit)
    )
    result = await session.execute(stmt)
    rows = [(row.started_at, float(row.max_weight)) for row in result]
    rows.reverse()
    return resolved, rows


async def get_top_users_by_sessions(
    session: AsyncSession, limit: int = 10
) -> list[dict]:
    stmt = (
        select(
            User.id,
            User.username,
            User.first_name,
            func.count(WorkoutSession.id).label("sessions_count"),
        )
        .outerjoin(WorkoutSession, and_(WorkoutSession.user_id == User.id, FINISHED))
        .group_by(User.id)
        .order_by(func.count(WorkoutSession.id).desc(), User.id.asc())
        .limit(limit)
    )
    result = await session.execute(stmt)
    return [
        {
            "id": row.id,
            "username": row.username,
            "first_name": row.first_name,
            "sessions": row.sessions_count,
        }
        for row in result
    ]


# --- Admin queries ---

async def get_user_profile_summary(session: AsyncSession, user_id: int) -> dict | None:
    user = await session.get(User, user_id)
    if user is None:
        return None
    sessions_count = (
        await session.execute(
            select(func.count(WorkoutSession.id)).where(WorkoutSession.user_id == user_id, FINISHED)
        )
    ).scalar_one()
    last_session_at = (
        await session.execute(
            select(func.max(WorkoutSession.started_at)).where(WorkoutSession.user_id == user_id, FINISHED)
        )
    ).scalar_one_or_none()
    last_weight = (
        await session.execute(
            select(BodyWeightEntry.weight_kg)
            .where(BodyWeightEntry.user_id == user_id)
            .order_by(BodyWeightEntry.logged_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    return {
        "id": user.id,
        "username": user.username,
        "first_name": user.first_name,
        "created_at": user.created_at,
        "sessions_count": sessions_count,
        "last_session_at": last_session_at,
        "current_weight": float(last_weight) if last_weight is not None else None,
    }


async def get_all_users(session: AsyncSession) -> list[User]:
    result = await session.execute(select(User).order_by(User.first_name))
    return list(result.scalars().all())


async def get_bookings_date_range(
    session: AsyncSession, start: dt.date, end: dt.date
) -> list[dict]:
    start_dt = datetime(start.year, start.month, start.day, 0, 0, 0)
    end_dt = datetime(end.year, end.month, end.day, 23, 59, 59)
    result = await session.execute(
        select(Booking, User)
        .join(User, Booking.user_id == User.id)
        .where(
            Booking.status == "active",
            Booking.slot_time >= start_dt,
            Booking.slot_time <= end_dt,
        )
        .order_by(Booking.slot_time)
    )
    return [
        {
            "booking_id": booking.id,
            "slot_time": booking.slot_time,
            "user_id": user.id,
            "first_name": user.first_name,
            "username": user.username,
        }
        for booking, user in result
    ]


async def get_booked_slots_with_users(
    session: AsyncSession, date: dt.date
) -> list[dict]:
    start = datetime(date.year, date.month, date.day, 0, 0, 0)
    end = datetime(date.year, date.month, date.day, 23, 59, 59)
    result = await session.execute(
        select(Booking, User)
        .join(User, Booking.user_id == User.id)
        .where(
            Booking.status == "active",
            Booking.slot_time >= start,
            Booking.slot_time <= end,
        )
        .order_by(Booking.slot_time)
    )
    return [
        {
            "booking_id": booking.id,
            "slot_time": booking.slot_time,
            "user_id": user.id,
            "first_name": user.first_name,
            "username": user.username,
        }
        for booking, user in result
    ]


async def cancel_booking_admin(session: AsyncSession, booking_id: int) -> Booking:
    booking = await session.get(Booking, booking_id)
    if booking is None or booking.status != "active":
        raise ValueError("not_found")
    booking.status = "cancelled"
    return booking


# --- Booking queries ---

async def get_booked_slots_for_date(
    session: AsyncSession, date: dt.date
) -> list[datetime]:
    start = datetime(date.year, date.month, date.day, 0, 0, 0)
    end = datetime(date.year, date.month, date.day, 23, 59, 59)
    result = await session.execute(
        select(Booking.slot_time)
        .where(
            Booking.status == "active",
            Booking.slot_time >= start,
            Booking.slot_time <= end,
        )
    )
    return list(result.scalars().all())


async def create_booking(
    session: AsyncSession, user_id: int, slot_time: datetime
) -> Booking:
    existing = await session.execute(
        select(Booking).where(
            Booking.slot_time == slot_time,
            Booking.status == "active",
        )
    )
    if existing.scalar_one_or_none() is not None:
        raise ValueError("slot_taken")
    booking = Booking(user_id=user_id, slot_time=slot_time)
    session.add(booking)
    try:
        await session.flush()
    except IntegrityError:
        # Partial unique index uq_booking_active_slot fired —
        # another request created an active booking for this slot first.
        await session.rollback()
        raise ValueError("slot_taken")
    return booking


async def get_user_bookings(
    session: AsyncSession, user_id: int, include_past: bool = False
) -> list[Booking]:
    stmt = select(Booking).where(
        Booking.user_id == user_id,
        Booking.status == "active",
    )
    if not include_past:
        stmt = stmt.where(Booking.slot_time >= datetime.utcnow())
    stmt = stmt.order_by(Booking.slot_time.asc())
    result = await session.execute(stmt)
    return list(result.scalars().all())


async def cancel_booking(
    session: AsyncSession, booking_id: int, user_id: int
) -> Booking:
    booking = await session.get(Booking, booking_id)
    if booking is None or booking.user_id != user_id or booking.status != "active":
        raise ValueError("not_found")
    booking.status = "cancelled"
    return booking


async def get_upcoming_bookings_needing_reminder(
    session: AsyncSession,
    window_start: datetime,
    window_end: datetime,
    reminder_field: str,
) -> list[Booking]:
    if reminder_field == "24h":
        sent_col = Booking.reminder_24h_sent
    else:
        sent_col = Booking.reminder_1h_sent
    result = await session.execute(
        select(Booking)
        .where(
            Booking.status == "active",
            Booking.slot_time >= window_start,
            Booking.slot_time <= window_end,
            sent_col == False,  # noqa: E712
        )
    )
    return list(result.scalars().all())


async def mark_reminder_sent(
    session: AsyncSession, booking_id: int, reminder_type: str
) -> None:
    booking = await session.get(Booking, booking_id)
    if booking is None:
        return
    if reminder_type == "24h":
        booking.reminder_24h_sent = True
    else:
        booking.reminder_1h_sent = True


# --- Period stats ---

async def get_period_stats(
    session: AsyncSession, user_id: int, start: dt.date, end: dt.date
) -> dict:
    start_dt = datetime(start.year, start.month, start.day, 0, 0, 0)
    end_dt = datetime(end.year, end.month, end.day, 23, 59, 59)

    sessions_stmt = (
        select(func.count(WorkoutSession.id))
        .where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.finished_at.isnot(None),
            WorkoutSession.started_at >= start_dt,
            WorkoutSession.started_at <= end_dt,
        )
    )
    sessions_count = (await session.execute(sessions_stmt)).scalar_one()

    volume_stmt = (
        select(VOLUME)
        .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            FINISHED,
            WORKING_SET,
            WorkoutSession.started_at >= start_dt,
            WorkoutSession.started_at <= end_dt,
        )
    )
    total_volume = float((await session.execute(volume_stmt)).scalar_one() or 0.0)

    top_ex_stmt = (
        select(WorkoutSet.exercise, func.max(EFFECTIVE_WEIGHT).label("max_weight"))
        .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            FINISHED,
            WORKING_SET,
            WorkoutSession.started_at >= start_dt,
            WorkoutSession.started_at <= end_dt,
        )
        .group_by(WorkoutSet.exercise)
        .order_by(func.max(EFFECTIVE_WEIGHT).desc())
        .limit(5)
    )
    top_exercises = [
        {"name": row.exercise, "max_weight": float(row.max_weight)}
        for row in await session.execute(top_ex_stmt)
    ]

    bw_stmt = (
        select(func.avg(BodyWeightEntry.weight_kg))
        .where(
            BodyWeightEntry.user_id == user_id,
            BodyWeightEntry.logged_at >= start_dt,
            BodyWeightEntry.logged_at <= end_dt,
        )
    )
    avg_bw_raw = (await session.execute(bw_stmt)).scalar_one_or_none()
    avg_bodyweight = round(float(avg_bw_raw), 1) if avg_bw_raw is not None else None

    return {
        "sessions_count": sessions_count,
        "total_volume": total_volume,
        "top_exercises": top_exercises,
        "avg_bodyweight": avg_bodyweight,
    }


# --- Sessions on sets ------------------------------------------------------

async def load_session(session: AsyncSession, session_id: int) -> WorkoutSession | None:
    """A session with its sets and exercise list loaded (needed for async access and
    for the delete cascade)."""
    result = await session.execute(
        select(WorkoutSession)
        .where(WorkoutSession.id == session_id)
        .options(
            selectinload(WorkoutSession.sets),
            selectinload(WorkoutSession.exercise_list),
            selectinload(WorkoutSession.legacy_entries),
        )
    )
    return result.scalar_one_or_none()


def ordered_sets(ws: WorkoutSession) -> list[WorkoutSet]:
    """Sets in workout order: by the exercise's place in the session, then set_no.
    Equal places (old rows all had order 0) keep the order exercises were recorded in."""
    place = {se.exercise: (se.order, se.id or 0) for se in ws.exercise_list}
    return sorted(ws.sets, key=lambda s: (place.get(s.exercise, (1 << 30, 0)), s.exercise, s.set_no, s.id or 0))


# --- Compatibility with the "sets × reps × weight" API --------------------
# Until the per-set screen replaces it, the Mini App shows and edits a workout as
# entries "name: sets × reps @ weight". Such an entry is a run of consecutive sets of
# one exercise with identical values; its id is the id of the run's first set, which
# stays stable while the entry is edited. Every write goes to workout_sets.

def _run_values(s: WorkoutSet) -> tuple:
    return (s.exercise, s.weight_kg, s.per_side, s.reps, s.side, s.warmup)


def set_runs(ws: WorkoutSession) -> list[list[WorkoutSet]]:
    runs: list[list[WorkoutSet]] = []
    for s in ordered_sets(ws):
        if runs and _run_values(runs[-1][-1]) == _run_values(s):
            runs[-1].append(s)
        else:
            runs.append([s])
    return runs


def run_entries(ws: WorkoutSession) -> list[dict]:
    """The session as legacy entries: {id, name, sets, reps, weight_kg, order}."""
    return [
        {"id": run[0].id, "name": run[0].exercise, "sets": len(run), "reps": run[0].reps,
         "weight_kg": run[0].weight_kg, "order": i}
        for i, run in enumerate(set_runs(ws))
    ]


async def _owned_session(session: AsyncSession, session_id: int, user_id: int) -> WorkoutSession:
    ws = await load_session(session, session_id)
    if ws is None or ws.user_id != user_id:
        raise ValueError("not_found")
    return ws


def _renumber(sets: list[WorkoutSet]) -> None:
    for no, s in enumerate(sets, start=1):
        s.set_no = no


def _drop_exercise_if_empty(ws: WorkoutSession, name: str) -> None:
    if not any(s.exercise == name for s in ws.sets):
        ws.exercise_list[:] = [se for se in ws.exercise_list if se.exercise != name]


async def add_exercise_run(
    session: AsyncSession, session_id: int, user_id: int,
    name: str, sets: int, reps: int, weight_kg: float,
) -> dict:
    ws = await _owned_session(session, session_id, user_id)
    added = _append_sets(ws, name, sets, reps, weight_kg)
    await session.flush()
    order = len(set_runs(ws)) - 1
    return {"id": added[0].id, "name": name, "sets": sets, "reps": reps, "weight_kg": weight_kg, "order": order}


async def update_exercise_run(
    session: AsyncSession, run_id: int, session_id: int, user_id: int,
    name: str, sets: int, reps: int, weight_kg: float,
) -> dict:
    ws = await _owned_session(session, session_id, user_id)
    runs = set_runs(ws)
    index = next((i for i, run in enumerate(runs) if run[0].id == run_id), None)
    if index is None:
        raise ValueError("not_found")
    run = runs[index]
    old_name = run[0].exercise
    old_sequence = [s for s in ordered_sets(ws) if s.exercise == old_name]
    start = old_sequence.index(run[0])
    before, after = old_sequence[:start], old_sequence[start + len(run):]

    kept, dropped = run[:sets], run[sets:]
    for s in kept:
        s.exercise, s.reps, s.weight_kg = name, reps, weight_kg
    for s in dropped:
        ws.sets.remove(s)
    template = run[0]
    added = [
        WorkoutSet(exercise=name, set_no=0, weight_kg=weight_kg, per_side=template.per_side, reps=reps,
                   side=template.side, warmup=template.warmup, client_uid=new_client_uid())
        for _ in range(sets - len(kept))
    ]
    ws.sets.extend(added)

    if name == old_name:
        _renumber(before + kept + added + after)
    else:
        _renumber(before + after)
        _ensure_exercise(ws, name)
        others = [s for s in ordered_sets(ws) if s.exercise == name and s not in kept and s not in added]
        _renumber(others + kept + added)
        _drop_exercise_if_empty(ws, old_name)
    await session.flush()
    return {"id": run[0].id, "name": name, "sets": sets, "reps": reps, "weight_kg": weight_kg, "order": index}


async def delete_exercise_run(session: AsyncSession, run_id: int, session_id: int, user_id: int) -> None:
    ws = await _owned_session(session, session_id, user_id)
    run = next((r for r in set_runs(ws) if r[0].id == run_id), None)
    if run is None:
        raise ValueError("not_found")
    name = run[0].exercise
    for s in run:
        ws.sets.remove(s)
    _renumber([s for s in ordered_sets(ws) if s.exercise == name])
    _drop_exercise_if_empty(ws, name)


async def delete_session(session: AsyncSession, session_id: int, user_id: int) -> None:
    ws = await load_session(session, session_id)
    if ws is None or ws.user_id != user_id:
        raise ValueError("not_found")
    await session.delete(ws)


# --- Template queries ---

async def get_user_templates(
    session: AsyncSession, user_id: int
) -> list[WorkoutTemplate]:
    result = await session.execute(
        select(WorkoutTemplate)
        .where(WorkoutTemplate.user_id == user_id)
        .options(selectinload(WorkoutTemplate.exercises))
        .order_by(WorkoutTemplate.created_at.desc())
    )
    return list(result.scalars().all())


async def create_template(
    session: AsyncSession,
    user_id: int,
    name: str,
    exercises: list[dict],
) -> WorkoutTemplate:
    tmpl = WorkoutTemplate(user_id=user_id, name=name)
    session.add(tmpl)
    await session.flush()
    for ex in exercises:
        session.add(TemplateExercise(template_id=tmpl.id, **ex))
    await session.flush()
    result = await session.execute(
        select(WorkoutTemplate)
        .where(WorkoutTemplate.id == tmpl.id)
        .options(selectinload(WorkoutTemplate.exercises))
    )
    return result.scalar_one()


async def update_template(
    session: AsyncSession,
    template_id: int,
    user_id: int,
    name: str,
    exercises: list[dict],
) -> WorkoutTemplate:
    tmpl = await session.get(WorkoutTemplate, template_id)
    if tmpl is None or tmpl.user_id != user_id:
        raise ValueError("not_found")
    tmpl.name = name
    await session.execute(
        delete(TemplateExercise).where(TemplateExercise.template_id == template_id)
    )
    for ex in exercises:
        session.add(TemplateExercise(template_id=template_id, **ex))
    await session.flush()
    result = await session.execute(
        select(WorkoutTemplate)
        .where(WorkoutTemplate.id == template_id)
        .options(selectinload(WorkoutTemplate.exercises))
    )
    return result.scalar_one()


async def delete_template(
    session: AsyncSession, template_id: int, user_id: int
) -> None:
    result = await session.execute(
        select(WorkoutTemplate)
        .where(WorkoutTemplate.id == template_id)
        .options(selectinload(WorkoutTemplate.exercises))
    )
    tmpl = result.scalar_one_or_none()
    if tmpl is None or tmpl.user_id != user_id:
        raise ValueError("not_found")
    await session.delete(tmpl)


async def get_week_stats(session: AsyncSession, user_id: int, week_offset: int = 0, tz_offset_min: int = 0) -> dict:
    now_local = datetime.utcnow() + dt.timedelta(minutes=tz_offset_min)
    week_start_local = now_local - dt.timedelta(
        days=now_local.weekday(), hours=now_local.hour,
        minutes=now_local.minute, seconds=now_local.second, microseconds=now_local.microsecond
    ) + dt.timedelta(weeks=week_offset)
    week_end_local = week_start_local + dt.timedelta(weeks=1)
    # Convert week boundaries back to UTC for DB comparison
    week_start = week_start_local - dt.timedelta(minutes=tz_offset_min)
    week_end = week_end_local - dt.timedelta(minutes=tz_offset_min)

    sessions_stmt = select(WorkoutSession).where(
        WorkoutSession.user_id == user_id,
        WorkoutSession.finished_at.isnot(None),
        WorkoutSession.started_at >= week_start,
        WorkoutSession.started_at < week_end,
    )
    rows = list((await session.execute(sessions_stmt)).scalars().all())

    duration_by_day: dict[int, float] = {}
    sessions_by_day: dict[int, int] = {}
    for ws in rows:
        local_dt = ws.started_at + dt.timedelta(minutes=tz_offset_min)
        wd = local_dt.weekday()
        dur = (ws.finished_at - ws.started_at).total_seconds() / 60.0
        duration_by_day[wd] = duration_by_day.get(wd, 0.0) + dur
        sessions_by_day[wd] = sessions_by_day.get(wd, 0) + 1

    days_list = [
        {
            "weekday": i,
            "duration_min": round(duration_by_day.get(i, 0.0), 1),
            "sessions_count": sessions_by_day.get(i, 0),
        }
        for i in range(7)
    ]

    volume_stmt = (
        select(VOLUME)
        .join(WorkoutSession, WorkoutSet.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            FINISHED,
            WORKING_SET,
            WorkoutSession.started_at >= week_start,
            WorkoutSession.started_at < week_end,
        )
    )
    total_volume = float((await session.execute(volume_stmt)).scalar_one() or 0.0)

    return {
        "days": days_list,
        "total_volume_week": round(total_volume),
        "total_sessions_week": len(rows),
        "week_start_iso": week_start_local.date().isoformat(),
    }
