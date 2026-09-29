"""Bug: user-supplied text (names, notes, exercise names) was inserted into
parse_mode=HTML messages unescaped, so Telegram rejected the whole message."""
from html import escape

from aiogram.types import InlineKeyboardMarkup

from bot.db import queries
from bot.keyboards.inline import StatsAction
from conftest import ADMIN_ID, EVIL, assert_telegram_html, texts


async def _workout_with_exercise(session_factory, user_id: int, notes: str | None, exercise: str) -> None:
    async with session_factory() as s:
        ws = await queries.create_workout_session(s, user_id, notes)
        await queries.add_exercise(s, ws.id, exercise, 3, 10, 50.0, 0)
        await queries.close_workout_session(s, ws.id)
        await s.commit()


async def test_start_greeting_escapes_first_name(harness):
    (reply,) = texts(await harness.send(harness.user(first_name=EVIL), "/start"))
    assert_telegram_html(reply)
    assert f"Привет, {escape(EVIL)}!" in reply


async def test_history_escapes_notes_and_exercise_names(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await _workout_with_exercise(session_factory, user.id, notes=EVIL, exercise=EVIL)

    (reply,) = texts(await harness.send(user, "/history"))
    assert_telegram_html(reply)
    assert reply.count(escape(EVIL)) == 2


async def test_stats_and_records_escape_exercise_names(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await _workout_with_exercise(session_factory, user.id, notes=None, exercise=EVIL)

    (stats_reply,) = texts(await harness.send(user, "/stats"))
    assert_telegram_html(stats_reply)
    assert escape(EVIL) in stats_reply

    requests = await harness.click(user, StatsAction(action="exercises").pack())
    (records_reply,) = texts(requests)
    assert_telegram_html(records_reply)
    assert escape(EVIL) in records_reply
    markup = next(r.reply_markup for r in requests if isinstance(getattr(r, "reply_markup", None), InlineKeyboardMarkup))
    assert markup.inline_keyboard[0][0].text == f"📈 {EVIL}"  # button labels are plain text, not HTML


async def test_admin_stats_escapes_user_names(harness):
    await harness.send(harness.user(user_id=5, first_name=EVIL), "/start")
    admin = harness.user(user_id=ADMIN_ID, first_name="Тренер")
    await harness.send(admin, "/start")

    (reply,) = texts(await harness.send(admin, "/admin_stats"))
    assert_telegram_html(reply)
    assert escape(EVIL) in reply


async def test_saved_exercise_confirmation_escapes_name(harness):
    user = harness.user()
    await harness.send(user, "/start")
    for step in ("/newworkout", "/skip", EVIL, "3", "10"):
        await harness.send(user, step)

    (reply,) = texts(await harness.send(user, "50"))
    assert_telegram_html(reply)
    assert f"<b>{escape(EVIL)}</b>" in reply
