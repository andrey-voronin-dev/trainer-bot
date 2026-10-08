"""Bug: reminders and booking notifications showed the slot in UTC with English
month names ("30 Sep 2026 15:00 UTC") while clients book in Moscow time.
Trainer notifications were also in English and included the raw client name."""
from datetime import datetime, timedelta
from html import escape

from bot.db.models import Booking, User
from bot.reminders import _send_due_reminders
from bot.timefmt import format_slot_msk
from conftest import ADMIN_ID, EVIL, TRAINER_ID, FakeBot, assert_telegram_html, tma_auth


def test_format_slot_msk_uses_moscow_time_and_russian_months():
    assert format_slot_msk(datetime(2026, 9, 30, 15, 0)) == "30 сентября 2026, 18:00 МСК"
    # crosses midnight and the year boundary when converted from UTC
    assert format_slot_msk(datetime(2026, 12, 31, 22, 0)) == "1 января 2027, 01:00 МСК"
    assert format_slot_msk(datetime(2026, 5, 1, 5, 0)) == "1 мая 2026, 08:00 МСК"


async def test_reminders_show_moscow_time(session_factory):
    now = datetime.utcnow()
    in_24h, in_1h = now + timedelta(hours=24), now + timedelta(hours=1)
    async with session_factory() as s:
        s.add(User(id=10, first_name="Клиент"))
        s.add_all([Booking(user_id=10, slot_time=in_24h), Booking(user_id=10, slot_time=in_1h)])
        await s.commit()

    bot = FakeBot()
    await _send_due_reminders(bot)

    assert sorted(bot.sent) == sorted([
        (10, f"Напоминание: тренировка через 24 часа — {format_slot_msk(in_24h)}"),
        (10, f"Напоминание: тренировка через 1 час — {format_slot_msk(in_1h)}"),
    ])
    assert all("UTC" not in text for _, text in bot.sent)


def _tomorrow_at(hour: int) -> datetime:
    return (datetime.utcnow() + timedelta(days=1)).replace(hour=hour, minute=0, second=0, microsecond=0)


async def test_trainer_is_notified_in_russian_with_moscow_time(api):
    headers = tma_auth(user_id=11, first_name=EVIL)
    slot = _tomorrow_at(15)

    created = await api.post("/api/bookings", json={"slot_time": slot.isoformat() + "Z"}, headers=headers)
    assert created.status_code == 201
    cancelled = await api.delete(f"/api/bookings/{created.json()['id']}", headers=headers)
    assert cancelled.status_code == 204

    assert api.fake_bot.sent == [
        (TRAINER_ID, f"Новая запись: {escape(EVIL)} — {format_slot_msk(slot)}"),
        (TRAINER_ID, f"Запись отменена: {escape(EVIL)} — {format_slot_msk(slot)}"),
    ]
    for _, text in api.fake_bot.sent:
        assert_telegram_html(text)


async def test_client_is_notified_in_moscow_time_when_trainer_books_and_cancels(api):
    client_headers = tma_auth(user_id=12, first_name="Клиент")
    assert (await api.get("/api/auth/me", headers=client_headers)).status_code == 200
    admin_headers = tma_auth(user_id=ADMIN_ID, first_name="Тренер")
    slot = _tomorrow_at(6)

    created = await api.post(
        "/api/admin/bookings", json={"user_id": 12, "slot_time": slot.isoformat() + "Z"}, headers=admin_headers
    )
    assert created.status_code == 201
    cancelled = await api.delete(f"/api/admin/bookings/{created.json()['id']}", headers=admin_headers)
    assert cancelled.status_code == 204

    assert api.fake_bot.sent == [
        (12, f"Тренер записал тебя на {format_slot_msk(slot)}"),
        (12, f"Тренер отменил твою запись на {format_slot_msk(slot)}"),
    ]


async def test_cancelling_a_past_booking_does_not_message_the_client(api, session_factory):
    """The session has been: «Тренер отменил твою запись» about it would only confuse."""
    async with session_factory() as s:
        s.add(User(id=13, first_name="Клиент"))
        past = Booking(user_id=13, slot_time=datetime.utcnow() - timedelta(hours=3))
        s.add(past)
        await s.commit()
        booking_id = past.id
    admin_headers = tma_auth(user_id=ADMIN_ID, first_name="Тренер")

    cancelled = await api.delete(f"/api/admin/bookings/{booking_id}", headers=admin_headers)

    assert cancelled.status_code == 204
    assert api.fake_bot.sent == []
