"""Bot messages and charts showed dates in UTC: a workout or weigh-in between
00:00 and 03:00 Moscow time appeared under the previous day. All users are UTC+3."""
from datetime import datetime

from bot import charts
from bot.db import queries
from bot.keyboards.inline import StatsAction
from bot.timefmt import format_date_msk, to_msk
from conftest import save_workout, texts

LATE_UTC = datetime(2026, 3, 1, 22, 30)  # 02.03.2026 01:30 in Moscow


def test_moscow_date_helpers():
    assert to_msk(LATE_UTC) == datetime(2026, 3, 2, 1, 30)
    assert format_date_msk(LATE_UTC) == "02.03.2026"
    assert format_date_msk(datetime(2026, 12, 31, 21, 0)) == "01.01.2027"


async def test_history_shows_moscow_date(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await save_workout(session_factory, user.id, [("Присед", 100.0)], started_at=LATE_UTC)

    (reply,) = texts(await harness.send(user, "/history"))

    assert "02.03.2026" in reply
    assert "01.03.2026" not in reply


async def test_bodyweight_confirmation_shows_moscow_date(harness, monkeypatch):
    class LateEvening(datetime):
        @classmethod
        def utcnow(cls):
            return LATE_UTC

    monkeypatch.setattr(queries, "datetime", LateEvening)
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    (reply,) = texts(await harness.send(user, "80"))

    assert "записан — 02.03.2026" in reply


async def _log_weight(session_factory, user_id: int, weight: float, at: datetime) -> None:
    async with session_factory() as s:
        entry = await queries.log_bodyweight(s, user_id, weight)
        entry.logged_at = at
        await s.commit()


async def test_single_weigh_in_message_shows_moscow_date(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await _log_weight(session_factory, user.id, 80.0, LATE_UTC)

    (reply,) = texts(await harness.click(user, StatsAction(action="bodyweight").pack()))

    assert "02.03.2026 — 80.0 кг" in reply


async def test_charts_get_moscow_dates(harness, session_factory, monkeypatch):
    plotted = {}

    def capture(key):
        def render(*args):
            plotted[key] = args[-1]  # rows: [(date, value)]
            return b"png"
        return render

    monkeypatch.setattr(charts, "render_bodyweight", capture("bodyweight"))
    monkeypatch.setattr(charts, "render_exercise_progress", capture("exercise"))
    user = harness.user()
    await harness.send(user, "/start")
    await _log_weight(session_factory, user.id, 80.0, datetime(2026, 3, 1, 10, 0))
    await _log_weight(session_factory, user.id, 79.5, LATE_UTC)
    await save_workout(session_factory, user.id, [("Присед", 100.0)], started_at=datetime(2026, 3, 1, 10, 0))
    await save_workout(session_factory, user.id, [("Присед", 105.0)], started_at=LATE_UTC)

    await harness.click(user, StatsAction(action="bodyweight").pack())
    requests = await harness.click(user, StatsAction(action="exercises").pack())
    markup = next(r.reply_markup for r in requests if getattr(r, "reply_markup", None))
    await harness.click(user, markup.inline_keyboard[0][0].callback_data)

    assert plotted["bodyweight"] == [(datetime(2026, 3, 1, 13, 0), 80.0), (datetime(2026, 3, 2, 1, 30), 79.5)]
    assert plotted["exercise"] == [(datetime(2026, 3, 1, 13, 0), 100.0), (datetime(2026, 3, 2, 1, 30), 105.0)]
