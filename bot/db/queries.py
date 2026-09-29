import datetime as dt
import json
from datetime import datetime

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.db.models import Booking, BodyWeightEntry, ExerciseEntry, TemplateExercise, User, WorkoutSession, WorkoutTemplate


def parse_favorites(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        return json.loads(raw)
    except Exception:
        return []


async def get_user_favorites(session: AsyncSession, user_id: int) -> list[str]:
    user = await session.get(User, user_id)
    return parse_favorites(user.favorite_exercises if user else None)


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


async def create_workout_session(
    session: AsyncSession, user_id: int, notes: str | None
) -> WorkoutSession:
    ws = WorkoutSession(user_id=user_id, notes=notes, started_at=datetime.utcnow())
    session.add(ws)
    await session.flush()
    return ws


async def close_workout_session(session: AsyncSession, session_id: int) -> None:
    ws = await session.get(WorkoutSession, session_id)
    if ws:
        ws.finished_at = datetime.utcnow()


async def add_exercise(
    session: AsyncSession,
    session_id: int,
    name: str,
    sets: int,
    reps: int,
    weight_kg: float,
    order: int,
) -> ExerciseEntry:
    entry = ExerciseEntry(
        session_id=session_id,
        name=name,
        sets=sets,
        reps=reps,
        weight_kg=weight_kg,
        order=order,
    )
    session.add(entry)
    await session.flush()
    return entry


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
        select(func.count(WorkoutSession.id)).where(WorkoutSession.user_id == user_id)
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
        .where(WorkoutSession.user_id == user_id)
        .options(selectinload(WorkoutSession.exercises))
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
        select(
            ExerciseEntry.name,
            func.max(ExerciseEntry.weight_kg).label("max_weight"),
        )
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(WorkoutSession.user_id == user_id)
        .group_by(ExerciseEntry.name)
        .order_by(func.max(ExerciseEntry.weight_kg).desc())
    )
    result = await session.execute(stmt)
    return [
        {"name": row.name, "max_weight": row.max_weight}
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
        select(func.count(WorkoutSession.id)).where(WorkoutSession.user_id == user_id)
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
    exercises_count = (
        await session.execute(select(func.count(ExerciseEntry.id)))
    ).scalar_one()
    bw_count = (
        await session.execute(select(func.count(BodyWeightEntry.id)))
    ).scalar_one()
    total_volume = (
        await session.execute(
            select(
                func.coalesce(
                    func.sum(
                        ExerciseEntry.sets * ExerciseEntry.reps * ExerciseEntry.weight_kg
                    ),
                    0.0,
                )
            )
        )
    ).scalar_one()
    return {
        "users": users_count,
        "sessions": sessions_count,
        "sessions_finished": finished_count,
        "exercises": exercises_count,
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


async def get_volume_per_session(
    session: AsyncSession, user_id: int, limit: int = 20
) -> list[tuple[datetime, float]]:
    stmt = (
        select(
            WorkoutSession.started_at,
            func.coalesce(
                func.sum(
                    ExerciseEntry.sets * ExerciseEntry.reps * ExerciseEntry.weight_kg
                ),
                0.0,
            ).label("volume"),
        )
        .join(ExerciseEntry, ExerciseEntry.session_id == WorkoutSession.id)
        .where(WorkoutSession.user_id == user_id)
        .group_by(WorkoutSession.id)
        .order_by(WorkoutSession.started_at.asc())
        .limit(limit)
    )
    result = await session.execute(stmt)
    return [(row.started_at, float(row.volume)) for row in result]


async def get_exercise_progress(
    session: AsyncSession, user_id: int, exercise_name_prefix: str, limit: int = 30
) -> tuple[str | None, list[tuple[datetime, float]]]:
    """Return (resolved_name, rows). Matches by `name LIKE prefix || '%'`, an exact
    name match wins over longer names sharing the prefix ("Жим" vs "Жим лёжа").
    resolved_name is None if nothing matches. rows are the latest `limit` sessions,
    oldest first."""
    name_stmt = (
        select(ExerciseEntry.name)
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            ExerciseEntry.name.like(exercise_name_prefix + "%"),
        )
        .order_by((ExerciseEntry.name == exercise_name_prefix).desc())
        .limit(1)
    )
    resolved = (await session.execute(name_stmt)).scalar_one_or_none()
    if resolved is None:
        return None, []

    stmt = (
        select(
            WorkoutSession.started_at,
            func.max(ExerciseEntry.weight_kg).label("max_weight"),
        )
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            ExerciseEntry.name == resolved,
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
        .outerjoin(WorkoutSession, WorkoutSession.user_id == User.id)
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
            select(func.count(WorkoutSession.id)).where(WorkoutSession.user_id == user_id)
        )
    ).scalar_one()
    last_session_at = (
        await session.execute(
            select(func.max(WorkoutSession.started_at)).where(WorkoutSession.user_id == user_id)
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
        select(
            func.coalesce(
                func.sum(ExerciseEntry.sets * ExerciseEntry.reps * ExerciseEntry.weight_kg),
                0.0,
            )
        )
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.finished_at.isnot(None),
            WorkoutSession.started_at >= start_dt,
            WorkoutSession.started_at <= end_dt,
        )
    )
    total_volume = float((await session.execute(volume_stmt)).scalar_one() or 0.0)

    top_ex_stmt = (
        select(
            ExerciseEntry.name,
            func.max(ExerciseEntry.weight_kg).label("max_weight"),
        )
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.started_at >= start_dt,
            WorkoutSession.started_at <= end_dt,
        )
        .group_by(ExerciseEntry.name)
        .order_by(func.max(ExerciseEntry.weight_kg).desc())
        .limit(5)
    )
    top_exercises = [
        {"name": row.name, "max_weight": row.max_weight}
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


# --- Session/exercise edit queries ---

async def update_session_notes(
    session: AsyncSession, session_id: int, user_id: int, notes: str | None
) -> WorkoutSession:
    result = await session.execute(
        select(WorkoutSession)
        .where(WorkoutSession.id == session_id, WorkoutSession.user_id == user_id)
        .options(selectinload(WorkoutSession.exercises))
    )
    ws = result.scalar_one_or_none()
    if ws is None:
        raise ValueError("not_found")
    ws.notes = notes
    return ws


async def update_exercise(
    session: AsyncSession,
    exercise_id: int,
    session_id: int,
    user_id: int,
    name: str,
    sets: int,
    reps: int,
    weight_kg: float,
) -> ExerciseEntry:
    result = await session.execute(
        select(ExerciseEntry)
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(
            ExerciseEntry.id == exercise_id,
            ExerciseEntry.session_id == session_id,
            WorkoutSession.user_id == user_id,
        )
    )
    entry = result.scalar_one_or_none()
    if entry is None:
        raise ValueError("not_found")
    entry.name = name
    entry.sets = sets
    entry.reps = reps
    entry.weight_kg = weight_kg
    return entry


async def delete_exercise(
    session: AsyncSession, exercise_id: int, session_id: int, user_id: int
) -> None:
    result = await session.execute(
        select(ExerciseEntry)
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(
            ExerciseEntry.id == exercise_id,
            ExerciseEntry.session_id == session_id,
            WorkoutSession.user_id == user_id,
        )
    )
    entry = result.scalar_one_or_none()
    if entry is None:
        raise ValueError("not_found")
    await session.delete(entry)


async def delete_session(session: AsyncSession, session_id: int, user_id: int) -> None:
    result = await session.execute(
        select(WorkoutSession)
        .where(WorkoutSession.id == session_id)
        .options(selectinload(WorkoutSession.exercises))
    )
    ws = result.scalar_one_or_none()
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
        select(func.coalesce(
            func.sum(ExerciseEntry.sets * ExerciseEntry.reps * ExerciseEntry.weight_kg), 0.0
        ))
        .join(WorkoutSession, ExerciseEntry.session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.finished_at.isnot(None),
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
