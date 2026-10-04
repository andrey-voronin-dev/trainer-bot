"""Item: existing tables get the columns the models gained since an older version.
The database below is shaped like one created by an older bot: no favorites,
no exercise order, bookings without status/reminder flags, no templates."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import inspect, text

from bot.db.base import engine, init_db
from bot.db.migrate import SchemaUpgradeError, upgrade_schema
from bot.db.models import Base
from bot.reminders import _send_due_reminders
from conftest import BotHarness, FakeBot, api_client, texts, tma_auth

OLD_SCHEMA = [
    """CREATE TABLE users (
        id BIGINT NOT NULL PRIMARY KEY,
        username VARCHAR(64),
        first_name VARCHAR(128) NOT NULL,
        created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL)""",
    """CREATE TABLE workout_sessions (
        id INTEGER NOT NULL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users (id),
        started_at DATETIME NOT NULL,
        finished_at DATETIME,
        notes VARCHAR(512))""",
    """CREATE TABLE exercise_entries (
        id INTEGER NOT NULL PRIMARY KEY,
        session_id INTEGER NOT NULL REFERENCES workout_sessions (id),
        name VARCHAR(128) NOT NULL,
        sets INTEGER NOT NULL,
        reps INTEGER NOT NULL,
        weight_kg FLOAT NOT NULL)""",
    """CREATE TABLE bodyweight_entries (
        id INTEGER NOT NULL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users (id),
        weight_kg FLOAT NOT NULL,
        logged_at DATETIME NOT NULL)""",
    """CREATE TABLE bookings (
        id INTEGER NOT NULL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users (id),
        slot_time DATETIME NOT NULL,
        created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL)""",
]

SLOT = (datetime.utcnow() + timedelta(hours=24)).replace(microsecond=0)
OLD_DATA = [
    "INSERT INTO users (id, username, first_name) VALUES (1, 'old_user', 'Старый')",
    "INSERT INTO workout_sessions (id, user_id, started_at, finished_at, notes) "
    "VALUES (1, 1, '2026-04-01 10:00:00', '2026-04-01 11:00:00', 'Ноги')",
    "INSERT INTO exercise_entries (session_id, name, sets, reps, weight_kg) VALUES (1, 'Присед', 5, 5, 100)",
    "INSERT INTO exercise_entries (session_id, name, sets, reps, weight_kg) VALUES (1, 'Выпады', 3, 12, 20)",
    "INSERT INTO bodyweight_entries (user_id, weight_kg, logged_at) VALUES (1, 82.5, '2026-04-01 09:00:00')",
    f"INSERT INTO bookings (id, user_id, slot_time) VALUES (1, 1, '{SLOT:%Y-%m-%d %H:%M:%S}')",
]


@pytest.fixture
async def old_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        for sql in OLD_SCHEMA + OLD_DATA:
            await conn.execute(text(sql))
    yield
    await engine.dispose()


async def _columns(table: str) -> set[str]:
    async with engine.connect() as conn:
        return await conn.run_sync(lambda c: {col["name"] for col in inspect(c).get_columns(table)})


async def _rows(sql: str) -> list[tuple]:
    async with engine.connect() as conn:
        return [tuple(r) for r in (await conn.execute(text(sql))).all()]


async def test_old_database_gets_new_columns_and_keeps_data(old_db):
    await init_db()

    assert "favorite_exercises" in await _columns("users")
    assert "order" in await _columns("exercise_entries")
    assert {"status", "reminder_24h_sent", "reminder_1h_sent"} <= await _columns("bookings")
    async with engine.connect() as conn:
        tables = await conn.run_sync(lambda c: set(inspect(c).get_table_names()))
    assert {"workout_templates", "template_exercises", "fsm_states"} <= tables

    # Old rows are intact and got the model defaults.
    assert await _rows("SELECT id, first_name, favorite_exercises FROM users") == [(1, "Старый", None)]
    assert await _rows('SELECT name, "order" FROM exercise_entries ORDER BY id') == [("Присед", 0), ("Выпады", 0)]
    assert await _rows("SELECT status, reminder_24h_sent, reminder_1h_sent FROM bookings") == [("active", 0, 0)]
    assert await _rows("SELECT weight_kg FROM bodyweight_entries") == [(82.5,)]


async def test_second_start_changes_nothing(old_db):
    await init_db()
    async with engine.begin() as conn:
        assert await conn.run_sync(upgrade_schema, Base.metadata) == []


async def test_app_works_on_an_upgraded_old_database(old_db):
    await init_db()

    # Mini App: profile, old workout, old booking, favorites (a new column).
    headers = tma_auth(user_id=1, first_name="Старый", username="old_user")
    async with api_client() as api:
        assert (await api.get("/api/auth/me", headers=headers)).status_code == 200
        sessions = (await api.get("/api/sessions", headers=headers)).json()["sessions"]
        assert [e["name"] for e in sessions[0]["exercises"]] == ["Присед", "Выпады"]
        assert [b["id"] for b in (await api.get("/api/bookings/my", headers=headers)).json()] == [1]
        favorites = await api.put("/api/favorites", json={"exercises": ["Присед"]}, headers=headers)
        assert favorites.json() == ["Присед"]

    # Reminder for the old booking uses the new flag columns, and is sent once.
    bot = FakeBot()
    await _send_due_reminders(bot)
    await _send_due_reminders(bot)
    assert [chat for chat, _ in bot.sent] == [1]

    # Bot: history and a new workout (FSM state now lives in the database).
    harness = BotHarness()
    user = harness.user(user_id=1, first_name="Старый", username="old_user")
    (history,) = texts(await harness.send(user, "/history"))
    # Old "5 × 5 @ 100" entry, migrated to five sets, keeps its place before "Выпады".
    assert "• Присед: 100×5 ×5\n    • Выпады: 20×12 ×3" in history
    await harness.send(user, "/newworkout")
    assert await harness.state(user) == "WorkoutFSM:waiting_for_session_notes"


async def test_columns_sqlite_cannot_add_are_reported_before_any_change():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        # An old users table without first_name: NOT NULL and no default.
        await conn.execute(text("CREATE TABLE users (id BIGINT NOT NULL PRIMARY KEY, username VARCHAR(64))"))
    try:
        with pytest.raises(SchemaUpgradeError, match="users.first_name"):
            await init_db()
        # favorite_exercises could be added, but nothing was applied.
        assert await _columns("users") == {"id", "username"}
    finally:
        await engine.dispose()
