"""Bug: the exercise chart button put the exercise name into callback_data and
truncated it by characters, but Telegram limits callback_data to 64 *bytes*
(a Cyrillic letter is 2 bytes) and aiogram forbids ':' in values. Long Russian
names or a colon broke the whole "records" keyboard."""
from datetime import datetime, timedelta
from html import escape

from aiogram.types import BufferedInputFile, InlineKeyboardMarkup

from bot.db import queries
from bot.keyboards.inline import StatsAction, exercise_chart_kb
from conftest import EVIL, assert_telegram_html, texts

LONG_NAME = "Жим гантелей на наклонной скамье под углом тридцать градусов"
COLON_NAME = "Присед: фронтальный"
# "Жим лёжа" is stored first, so a bare prefix match for "Жим" would pick it.
SHARED_PREFIX = ("Жим лёжа", "Жим")


def test_keyboard_fits_telegram_limit_for_long_and_colon_names():
    names = [LONG_NAME, COLON_NAME, *SHARED_PREFIX, "a" * 128, "💪" * 40]
    markup = exercise_chart_kb(names)

    buttons = [row[0] for row in markup.inline_keyboard]
    assert [b.text for b in buttons] == [f"📈 {n}" for n in names]
    payloads = [b.callback_data for b in buttons]
    assert all(len(p.encode()) <= 64 for p in payloads)
    assert len(set(payloads)) == len(names)


async def _add_sessions(session_factory, user_id: int, name: str, weights: list[float]) -> None:
    start = datetime(2026, 1, 1)
    async with session_factory() as s:
        for i, weight in enumerate(weights):
            ws = await queries.create_workout_session(s, user_id, None)
            ws.started_at = start + timedelta(days=i)
            await queries.add_exercise(s, ws.id, name, 3, 10, weight, 0)
            await queries.close_workout_session(s, ws.id)
        await s.commit()


async def test_each_chart_button_opens_its_own_exercise(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    names = [*SHARED_PREFIX, LONG_NAME, COLON_NAME]
    for i, name in enumerate(names):
        await _add_sessions(session_factory, user.id, name, [10.0 + i, 20.0 + i])

    requests = await harness.click(user, StatsAction(action="exercises").pack())
    markup = next(r.reply_markup for r in requests if isinstance(getattr(r, "reply_markup", None), InlineKeyboardMarkup))
    buttons = {row[0].text.removeprefix("📈 "): row[0].callback_data for row in markup.inline_keyboard}
    assert set(buttons) == set(names)

    for name, data in buttons.items():
        (photo_request,) = [r for r in await harness.click(user, data) if isinstance(getattr(r, "photo", None), BufferedInputFile)]
        assert photo_request.caption == f"🏋️ Прогресс: {escape(name)}"


async def test_single_session_chart_message_is_valid_html(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await _add_sessions(session_factory, user.id, EVIL, [42.5])

    requests = await harness.click(user, StatsAction(action="exercises").pack())
    markup = next(r.reply_markup for r in requests if isinstance(getattr(r, "reply_markup", None), InlineKeyboardMarkup))

    (reply,) = texts(await harness.click(user, markup.inline_keyboard[0][0].callback_data))
    assert_telegram_html(reply)
    assert f"<b>{escape(EVIL)}</b>" in reply


async def test_progress_query_prefers_exact_name_over_shared_prefix(session_factory):
    await _add_sessions(session_factory, 1, "Жим лёжа", [100.0])
    await _add_sessions(session_factory, 1, "Жим", [30.0])

    async with session_factory() as s:
        name, rows = await queries.get_exercise_progress(s, 1, "Жим")
    assert name == "Жим"
    assert [w for _, w in rows] == [30.0]
