import asyncio
import logging
from datetime import datetime, timedelta

from aiogram import Bot

from bot.db.base import async_session_factory
from bot.db.queries import get_upcoming_bookings_needing_reminder, mark_reminder_sent
from bot.timefmt import format_slot_msk

log = logging.getLogger(__name__)
_CHECK_INTERVAL = 60  # seconds


async def reminder_loop(bot: Bot) -> None:
    while True:
        try:
            await _send_due_reminders(bot)
        except Exception:
            log.exception("Reminder loop error")
        await asyncio.sleep(_CHECK_INTERVAL)


async def _send_due_reminders(bot: Bot) -> None:
    now = datetime.utcnow()
    async with async_session_factory() as session:
        # 24h window: slot_time between 23h and 25h from now
        bookings_24h = await get_upcoming_bookings_needing_reminder(
            session,
            window_start=now + timedelta(hours=23),
            window_end=now + timedelta(hours=25),
            reminder_field="24h",
        )
        for b in bookings_24h:
            slot_str = format_slot_msk(b.slot_time)
            await _try_send(bot, b.user_id, f"Напоминание: тренировка через 24 часа — {slot_str}")
            await mark_reminder_sent(session, b.id, "24h")

        # 1h window: slot_time between 50m and 70m from now
        bookings_1h = await get_upcoming_bookings_needing_reminder(
            session,
            window_start=now + timedelta(minutes=50),
            window_end=now + timedelta(minutes=70),
            reminder_field="1h",
        )
        for b in bookings_1h:
            slot_str = format_slot_msk(b.slot_time)
            await _try_send(bot, b.user_id, f"Напоминание: тренировка через 1 час — {slot_str}")
            await mark_reminder_sent(session, b.id, "1h")

        await session.commit()


async def _try_send(bot: Bot, user_id: int, text: str) -> None:
    try:
        await bot.send_message(user_id, text)
    except Exception:
        log.warning("Could not send reminder to user %s", user_id)
