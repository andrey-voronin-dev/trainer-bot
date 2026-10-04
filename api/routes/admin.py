import datetime as dt
import logging
from datetime import date as dtdate, datetime, timedelta

from aiogram import Bot
from aiogram.types import BufferedInputFile
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user
from api.deps import get_bot, get_db_session
from api.schemas import (
    AddExerciseRequest,
    ExportRequest,
    ExportResponse,
    AdminBookingSlot,
    AdminCreateBookingRequest,
    AdminUserSchema,
    BodyWeightEntrySchema,
    BookingSchema,
    ClientProfileResponse,
    ExerciseEntrySchema,
    ExercisePRSchema,
    ExerciseProgressPoint,
    ExerciseProgressResponse,
    PeriodCompareResponse,
    PeriodStats,
    PeriodTopExercise,
    SessionsListResponse,
    UpdateExerciseRequest,
    UpdateSessionRequest,
    WeekDayStats,
    WeekStatsResponse,
    WorkoutSessionSchema,
    session_schema,
)
from bot.config import settings
from bot.db.models import User
from bot.db.queries import (
    add_exercise_run,
    cancel_booking_admin,
    count_recent_sessions,
    create_booking,
    delete_bodyweight_entry,
    delete_exercise_run,
    delete_session,
    get_all_users,
    get_booked_slots_with_users,
    get_bodyweight_series,
    get_bookings_date_range,
    get_exercise_prs,
    get_exercise_progress,
    get_period_stats,
    get_recent_sessions,
    get_user_bookings,
    get_user_profile_summary,
    get_week_stats,
    load_session,
    update_exercise_run,
)
from bot.export import build_export, export_caption
from bot.timefmt import format_slot_msk

log = logging.getLogger(__name__)
router = APIRouter()


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.id not in settings.admin_id_set:
        raise HTTPException(status_code=403, detail="Admin only")
    return current_user


# --- Booking management (existing) -----------------------------------

@router.get("/admin/users", response_model=list[AdminUserSchema])
async def list_users(
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> list[AdminUserSchema]:
    users = await get_all_users(db)
    return [AdminUserSchema(id=u.id, first_name=u.first_name, username=u.username) for u in users]


@router.get("/admin/bookings", response_model=list[AdminBookingSlot])
async def admin_get_bookings(
    date: str,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> list[AdminBookingSlot]:
    try:
        parsed = datetime.strptime(date, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")
    slots = await get_booked_slots_with_users(db, parsed)
    return [AdminBookingSlot(**s) for s in slots]


@router.get("/admin/bookings/monthly", response_model=list[AdminBookingSlot])
async def admin_get_monthly_bookings(
    start: str,
    end: str,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> list[AdminBookingSlot]:
    try:
        start_date = datetime.strptime(start, "%Y-%m-%d").date()
        end_date = datetime.strptime(end, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")
    slots = await get_bookings_date_range(db, start_date, end_date)
    return [AdminBookingSlot(**s) for s in slots]


@router.post("/admin/bookings", response_model=BookingSchema, status_code=201)
async def admin_create_booking(
    body: AdminCreateBookingRequest,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
    bot: Bot = Depends(get_bot),
) -> BookingSchema:
    slot_time = body.slot_time.replace(tzinfo=None)
    if slot_time.minute != 0 or slot_time.second != 0:
        raise HTTPException(status_code=400, detail="Booking must be on a whole hour")
    if slot_time < datetime.utcnow():
        raise HTTPException(status_code=400, detail="Cannot book a slot in the past")
    target = await db.get(User, body.user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    try:
        booking = await create_booking(db, body.user_id, slot_time)
    except ValueError:
        raise HTTPException(status_code=409, detail="This slot is already taken")
    try:
        await bot.send_message(body.user_id, f"Тренер записал вас на {format_slot_msk(slot_time)}")
    except Exception:
        log.warning("Could not notify user about booking")
    return BookingSchema.model_validate(booking)


@router.delete("/admin/bookings/{booking_id}", status_code=204)
async def admin_cancel_booking(
    booking_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
    bot: Bot = Depends(get_bot),
) -> None:
    try:
        booking = await cancel_booking_admin(db, booking_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Booking not found")
    try:
        await bot.send_message(booking.user_id, f"Тренер отменил вашу запись на {format_slot_msk(booking.slot_time)}")
    except Exception:
        log.warning("Could not notify user about cancellation")


# --- Client portfolio: read endpoints --------------------------------

@router.get("/admin/clients/{client_id}/profile", response_model=ClientProfileResponse)
async def admin_client_profile(
    client_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> ClientProfileResponse:
    summary = await get_user_profile_summary(db, client_id)
    if summary is None:
        raise HTTPException(status_code=404, detail="Client not found")
    return ClientProfileResponse(**summary)


@router.get("/admin/clients/{client_id}/sessions", response_model=SessionsListResponse)
async def admin_client_sessions(
    client_id: int,
    limit: int = 5,
    offset: int = 0,
    date: str | None = None,
    tz_offset: int = 0,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> SessionsListResponse:
    date_obj = dtdate.fromisoformat(date) if date else None
    sessions = await get_recent_sessions(
        db, client_id,
        limit=limit, offset=offset,
        date_local=date_obj, tz_offset_min=tz_offset,
    )
    has_more = False if date_obj else await count_recent_sessions(db, client_id, offset=offset + limit)
    return SessionsListResponse(
        sessions=[session_schema(s) for s in sessions],
        has_more=has_more,
    )


@router.get("/admin/clients/{client_id}/bodyweight", response_model=list[BodyWeightEntrySchema])
async def admin_client_bodyweight(
    client_id: int,
    limit: int = 60,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> list[BodyWeightEntrySchema]:
    entries = await get_bodyweight_series(db, client_id, limit=limit)
    return [BodyWeightEntrySchema.model_validate(e) for e in entries]


@router.get("/admin/clients/{client_id}/stats/prs", response_model=list[ExercisePRSchema])
async def admin_client_prs(
    client_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> list[ExercisePRSchema]:
    prs = await get_exercise_prs(db, client_id)
    return [ExercisePRSchema(**pr) for pr in prs]


@router.get("/admin/clients/{client_id}/stats/week", response_model=WeekStatsResponse)
async def admin_client_week(
    client_id: int,
    week_offset: int = Query(0, ge=-52, le=0),
    tz_offset: int = Query(0, ge=-720, le=840),
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> WeekStatsResponse:
    data = await get_week_stats(db, client_id, week_offset, tz_offset)
    return WeekStatsResponse(
        days=[WeekDayStats(**d) for d in data["days"]],
        total_volume_week=data["total_volume_week"],
        total_sessions_week=data["total_sessions_week"],
        week_start_iso=data["week_start_iso"],
    )


@router.get("/admin/clients/{client_id}/stats/exercise/{name}", response_model=ExerciseProgressResponse)
async def admin_client_exercise_progress(
    client_id: int,
    name: str,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> ExerciseProgressResponse:
    resolved_name, data = await get_exercise_progress(db, client_id, name)
    return ExerciseProgressResponse(
        exercise_name=resolved_name,
        data=[ExerciseProgressPoint(date=d, max_weight=w) for d, w in data],
    )


@router.get("/admin/clients/{client_id}/stats/compare", response_model=PeriodCompareResponse)
async def admin_client_compare(
    client_id: int,
    p1_start: dt.date = Query(...),
    p1_end: dt.date = Query(...),
    p2_start: dt.date = Query(...),
    p2_end: dt.date = Query(...),
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> PeriodCompareResponse:
    s1 = await get_period_stats(db, client_id, p1_start, p1_end)
    s2 = await get_period_stats(db, client_id, p2_start, p2_end)

    def to_schema(d: dict) -> PeriodStats:
        return PeriodStats(
            sessions_count=d["sessions_count"],
            total_volume=d["total_volume"],
            top_exercises=[PeriodTopExercise(**e) for e in d["top_exercises"]],
            avg_bodyweight=d["avg_bodyweight"],
        )

    return PeriodCompareResponse(period1=to_schema(s1), period2=to_schema(s2))


@router.get("/admin/clients/{client_id}/bookings", response_model=list[BookingSchema])
async def admin_client_bookings(
    client_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> list[BookingSchema]:
    bookings = await get_user_bookings(db, client_id, include_past=False)
    return [BookingSchema.model_validate(b) for b in bookings]


# --- Client portfolio: write endpoints (full edit) -------------------

@router.patch("/admin/clients/{client_id}/sessions/{session_id}", response_model=WorkoutSessionSchema)
async def admin_patch_session(
    client_id: int,
    session_id: int,
    body: UpdateSessionRequest,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> WorkoutSessionSchema:
    ws = await load_session(db, session_id)
    if ws is None or ws.user_id != client_id:
        raise HTTPException(status_code=404, detail="Session not found")

    fields = body.model_fields_set
    if "notes" in fields:
        ws.notes = body.notes
    if body.started_at is not None:
        ws.started_at = body.started_at.replace(tzinfo=None)
    if body.finished_at is not None:
        ws.finished_at = body.finished_at.replace(tzinfo=None)
    elif body.duration_min is not None:
        ws.started_at = datetime.utcnow() - timedelta(minutes=body.duration_min)
    return session_schema(ws)


@router.delete("/admin/clients/{client_id}/sessions/{session_id}", status_code=204)
async def admin_delete_session(
    client_id: int,
    session_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    try:
        await delete_session(db, session_id, client_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Session not found")


@router.post("/admin/clients/{client_id}/sessions/{session_id}/exercises", response_model=ExerciseEntrySchema)
async def admin_add_exercise(
    client_id: int,
    session_id: int,
    body: AddExerciseRequest,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> ExerciseEntrySchema:
    try:
        entry = await add_exercise_run(
            db, session_id, client_id, body.name, body.sets, body.reps, body.weight_kg,
        )
    except ValueError:
        raise HTTPException(status_code=404, detail="Session not found")
    return ExerciseEntrySchema(**entry)


@router.put("/admin/clients/{client_id}/sessions/{session_id}/exercises/{exercise_id}", response_model=ExerciseEntrySchema)
async def admin_update_exercise(
    client_id: int,
    session_id: int,
    exercise_id: int,
    body: UpdateExerciseRequest,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> ExerciseEntrySchema:
    try:
        entry = await update_exercise_run(
            db, exercise_id, session_id, client_id,
            body.name, body.sets, body.reps, body.weight_kg,
        )
        return ExerciseEntrySchema(**entry)
    except ValueError:
        raise HTTPException(status_code=404, detail="Exercise not found")


@router.delete("/admin/clients/{client_id}/sessions/{session_id}/exercises/{exercise_id}", status_code=204)
async def admin_delete_exercise(
    client_id: int,
    session_id: int,
    exercise_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    try:
        await delete_exercise_run(db, exercise_id, session_id, client_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Exercise not found")


@router.delete("/admin/clients/{client_id}/bodyweight/{entry_id}", status_code=204)
async def admin_delete_bodyweight(
    client_id: int,
    entry_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    try:
        await delete_bodyweight_entry(db, entry_id, client_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Entry not found")


# --- Export for the external analysis base ---------------------------

@router.post("/admin/export", response_model=ExportResponse)
async def admin_export(
    body: ExportRequest,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
    bot: Bot = Depends(get_bot),
) -> ExportResponse:
    """The bot sends the archive to the trainer's chat (same as /export)."""
    export = await build_export(db, body.days)
    try:
        await bot.send_document(
            admin.id, BufferedInputFile(export.content, export.filename), caption=export_caption(export)
        )
    except Exception:
        log.exception("Could not send the export to %s", admin.id)
        raise HTTPException(status_code=502, detail="Could not send the file in Telegram")
    return ExportResponse(filename=export.filename, sent_to=admin.id)
