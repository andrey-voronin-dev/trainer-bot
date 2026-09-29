"""Bug: series for charts were sorted oldest-first *before* LIMIT, so after 60
weigh-ins (or 30 sessions of one exercise) the newest data never showed up and
the Mini App kept showing an old "current weight"."""
from datetime import datetime, timedelta

from bot.db import queries
from conftest import tma_auth

START = datetime(2026, 1, 1)


async def _log_weights(session_factory, user_id: int, count: int) -> None:
    async with session_factory() as s:
        for i in range(count):
            entry = await queries.log_bodyweight(s, user_id, 70.0 + i)
            entry.logged_at = START + timedelta(days=i)
        await s.commit()


async def test_bodyweight_series_returns_latest_entries_oldest_first(session_factory):
    await _log_weights(session_factory, 1, 70)

    async with session_factory() as s:
        entries = await queries.get_bodyweight_series(s, 1, limit=60)

    assert [e.weight_kg for e in entries] == [70.0 + i for i in range(10, 70)]


async def test_exercise_progress_returns_latest_sessions_oldest_first(session_factory):
    async with session_factory() as s:
        for i in range(35):
            ws = await queries.create_workout_session(s, 1, None)
            ws.started_at = START + timedelta(days=i)
            await queries.add_exercise(s, ws.id, "Присед", 5, 5, 100.0 + i, 0)
        await s.commit()

    async with session_factory() as s:
        name, rows = await queries.get_exercise_progress(s, 1, "Присед", limit=30)

    assert name == "Присед"
    assert [w for _, w in rows] == [100.0 + i for i in range(5, 35)]
    assert rows[0][0] < rows[-1][0]


async def test_mini_app_current_weight_is_the_newest_entry(api, session_factory):
    headers = tma_auth(user_id=7)
    assert (await api.get("/api/auth/me", headers=headers)).status_code == 200
    await _log_weights(session_factory, 7, 65)

    response = await api.get("/api/bodyweight?limit=60", headers=headers)

    assert response.status_code == 200
    weights = [e["weight_kg"] for e in response.json()]
    assert len(weights) == 60
    assert weights[-1] == 70.0 + 64  # Home.tsx shows the last element as "current weight"
