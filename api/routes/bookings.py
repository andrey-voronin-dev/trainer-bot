import logging
from datetime import datetime
from html import escape

from aiogram import Bot
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user
from api.deps import get_bot, get_db_session
from api.schemas import AvailabilityResponse, BookingSchema, CreateBookingRequest
from bot.config import settings
from bot.db.models import User
from bot.db.queries import (
    cancel_booking,
    create_booking,
    get_booked_slots_for_date,
    get_user_bookings,
)
from bot.timefmt import format_slot_msk

log = logging.getLogger(__name__)
router = APIRouter()


def _user_display(user: User) -> str:
    # The bot sends messages with parse_mode=HTML, so user-supplied names must be escaped.
    return escape(f"@{user.username}" if user.username else user.first_name)


@router.get("/bookings/availability", response_model=AvailabilityResponse)
async def get_availability(
    date: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> AvailabilityResponse:
    try:
        parsed = datetime.strptime(date, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")

    booked = await get_booked_slots_for_date(db, parsed)
    booked_slots = [s.strftime("%Y-%m-%dT%H:%M:%S") for s in booked]

    return AvailabilityResponse(
        date=date,
        booked_slots=booked_slots,
        working_hours_start=settings.working_hours_start,
        working_hours_end=settings.working_hours_end,
    )


@router.post("/bookings", response_model=BookingSchema, status_code=201)
async def book_slot(
    body: CreateBookingRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
    bot: Bot = Depends(get_bot),
) -> BookingSchema:
    slot_time = body.slot_time.replace(tzinfo=None)

    if slot_time.minute != 0 or slot_time.second != 0:
        raise HTTPException(status_code=400, detail="Booking must be on a whole hour")

    if slot_time.hour < settings.working_hours_start or slot_time.hour >= settings.working_hours_end:
        raise HTTPException(
            status_code=400,
            detail=f"Slot must be within working hours {settings.working_hours_start}:00–{settings.working_hours_end}:00 UTC",
        )

    if slot_time < datetime.utcnow():
        raise HTTPException(status_code=400, detail="Cannot book a slot in the past")

    try:
        booking = await create_booking(db, current_user.id, slot_time)
    except ValueError:
        raise HTTPException(status_code=409, detail="This slot is already taken")

    if settings.trainer_id:
        try:
            await bot.send_message(
                settings.trainer_id,
                f"Новая запись: {_user_display(current_user)} — {format_slot_msk(slot_time)}",
            )
        except Exception:
            log.warning("Could not notify trainer about new booking")

    return BookingSchema.model_validate(booking)


@router.get("/bookings/my", response_model=list[BookingSchema])
async def my_bookings(
    include_past: bool = False,  # the home calendar shows past bookings too
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[BookingSchema]:
    bookings = await get_user_bookings(db, current_user.id, include_past=include_past)
    return [BookingSchema.model_validate(b) for b in bookings]


@router.delete("/bookings/{booking_id}", status_code=204)
async def cancel_booking_route(
    booking_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
    bot: Bot = Depends(get_bot),
) -> None:
    try:
        booking = await cancel_booking(db, booking_id, current_user.id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Booking not found")

    if settings.trainer_id:
        try:
            await bot.send_message(
                settings.trainer_id,
                f"Запись отменена: {_user_display(current_user)} — {format_slot_msk(booking.slot_time)}",
            )
        except Exception:
            log.warning("Could not notify trainer about cancellation")
