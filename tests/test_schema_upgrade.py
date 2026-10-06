"""upgrade_schema: existing tables get the columns the models gained since an older
version (kept for future model changes). The database below is shaped like one
created by an older bot: no favorites, sessions without joint_id/created_by,
bookings without status/reminder flags, no templates."""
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

    assert {"favorite_exercises", "weekly_goal"} <= await _columns("users")
    assert {"joint_id", "created_by", "kind"} <= await _columns("workout_sessions")
    assert {"status", "reminder_24h_sent", "reminder_1h_sent"} <= await _columns("bookings")
    async with engine.connect() as conn:
        tables = await conn.run_sync(lambda c: set(inspect(c).get_table_names()))
        session_indexes = await conn.run_sync(lambda c: {i["name"] for i in inspect(c).get_indexes("workout_sessions")})
    assert {"workout_sets", "session_exercises", "custom_exercises", "workout_templates", "fsm_states"} <= tables
    assert "ix_workout_sessions_joint_id" in session_indexes  # index of an added column

    # Old rows are intact and got the model defaults.
    assert await _rows("SELECT id, first_name, favorite_exercises, weekly_goal FROM users") == [(1, "Старый", None, 3)]
    assert await _rows("SELECT id, notes, joint_id, created_by, kind FROM workout_sessions") == [
        (1, "Ноги", None, None, "strength"),
    ]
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
        assert [(s["notes"], s["sets"]) for s in sessions] == [("Ноги", [])]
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
    assert '1. 01.04.2026 — "Ноги" (0 упр.)' in history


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


# A database as master left it before plans (180d8c3): sessions already have kind, there
# is no plan_id; templates — plans now — keep sets/reps/weight. Only the tables that
# matter here; init_db creates the rest.
MASTER_SCHEMA = [
    """CREATE TABLE users (
        id BIGINT NOT NULL, username VARCHAR(64), first_name VARCHAR(128) NOT NULL,
        created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, favorite_exercises TEXT,
        PRIMARY KEY (id))""",
    """CREATE TABLE workout_sessions (
        id INTEGER NOT NULL, user_id BIGINT NOT NULL, started_at DATETIME NOT NULL, finished_at DATETIME,
        notes VARCHAR(512), joint_id VARCHAR(36), created_by BIGINT,
        kind VARCHAR(16) DEFAULT 'strength' NOT NULL,
        PRIMARY KEY (id), FOREIGN KEY(user_id) REFERENCES users (id))""",
    "CREATE INDEX ix_workout_sessions_user_id ON workout_sessions (user_id)",
    "CREATE INDEX ix_workout_sessions_joint_id ON workout_sessions (joint_id)",
    """CREATE TABLE workout_sets (
        id INTEGER NOT NULL, session_id INTEGER NOT NULL, exercise VARCHAR(128) NOT NULL,
        set_no INTEGER NOT NULL, weight_kg FLOAT NOT NULL, per_side BOOLEAN NOT NULL, reps INTEGER NOT NULL,
        side VARCHAR(1), warmup BOOLEAN NOT NULL, rpe FLOAT, client_uid VARCHAR(36) NOT NULL,
        created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
        PRIMARY KEY (id), FOREIGN KEY(session_id) REFERENCES workout_sessions (id), UNIQUE (client_uid))""",
    """CREATE TABLE session_exercises (
        id INTEGER NOT NULL, session_id INTEGER NOT NULL, exercise VARCHAR(128) NOT NULL,
        "order" INTEGER NOT NULL, effort VARCHAR(16), note VARCHAR(512),
        PRIMARY KEY (id), UNIQUE (session_id, exercise), FOREIGN KEY(session_id) REFERENCES workout_sessions (id))""",
    """CREATE TABLE workout_templates (
        id INTEGER NOT NULL, user_id BIGINT NOT NULL, name VARCHAR(128) NOT NULL,
        created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
        PRIMARY KEY (id), FOREIGN KEY(user_id) REFERENCES users (id))""",
    """CREATE TABLE template_exercises (
        id INTEGER NOT NULL, template_id INTEGER NOT NULL, name VARCHAR(128) NOT NULL, sets INTEGER NOT NULL,
        reps INTEGER NOT NULL, weight_kg FLOAT NOT NULL, "order" INTEGER NOT NULL,
        PRIMARY KEY (id), FOREIGN KEY(template_id) REFERENCES workout_templates (id))""",
]
MASTER_DATA = [
    "INSERT INTO users (id, username, first_name) VALUES (1, 'anna', 'Анна')",
    "INSERT INTO workout_sessions (id, user_id, started_at, finished_at, notes, joint_id, created_by, kind) VALUES "
    "(1, 1, '2026-09-28 15:00:00', '2026-09-28 16:00:00', NULL, 'j-1', 1, 'strength'), "
    "(2, 1, '2026-09-29 15:00:00', '2026-09-29 15:00:00', '3 раунда', NULL, 1, 'boxing')",
    "INSERT INTO workout_sets (id, session_id, exercise, set_no, weight_kg, per_side, reps, side, warmup, rpe, "
    "client_uid, created_at, updated_at) VALUES (1, 1, 'Присед', 1, 60, 0, 5, NULL, 0, 8, 'u-1', "
    "'2026-09-28 15:10:00', '2026-09-28 15:10:00')",
    "INSERT INTO session_exercises (id, session_id, exercise, \"order\", effort, note) "
    "VALUES (1, 1, 'Присед', 1, 'easy', 'легко')",
    "INSERT INTO workout_templates (id, user_id, name, created_at) VALUES (1, 1, 'Ноги', '2026-08-01 10:00:00')",
    "INSERT INTO template_exercises (id, template_id, name, sets, reps, weight_kg, \"order\") VALUES "
    "(1, 1, 'Присед', 5, 5, 100, 0), (2, 1, 'Выпады', 3, 10, 20, 1)",
]


@pytest.fixture
async def master_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        for sql in MASTER_SCHEMA + MASTER_DATA:
            await conn.execute(text(sql))
    yield
    await engine.dispose()


async def test_master_database_gets_plan_id_and_keeps_data(master_db):
    await init_db()

    assert "plan_id" in await _columns("workout_sessions")
    async with engine.connect() as conn:
        session_indexes = await conn.run_sync(lambda c: {i["name"] for i in inspect(c).get_indexes("workout_sessions")})
    assert "ix_workout_sessions_plan_id" in session_indexes
    assert await _rows("SELECT id, user_id, joint_id, created_by, kind, notes, plan_id FROM workout_sessions") == [
        (1, 1, "j-1", 1, "strength", None, None), (2, 1, None, 1, "boxing", "3 раунда", None),
    ]
    assert await _rows("SELECT exercise, weight_kg, reps, rpe, client_uid FROM workout_sets") == [
        ("Присед", 60.0, 5, 8.0, "u-1"),
    ]
    assert await _rows('SELECT exercise, "order", effort, note FROM session_exercises') == [("Присед", 1, "easy", "легко")]
    assert await _rows('SELECT name, sets, reps, weight_kg, "order" FROM template_exercises ORDER BY id') == [
        ("Присед", 5, 5, 100.0, 0), ("Выпады", 3, 10, 20.0, 1),
    ]
    async with engine.begin() as conn:
        assert await conn.run_sync(upgrade_schema, Base.metadata) == []  # nothing left to add

    # The old template is a plan, never done by the plan yet; the app works on this base.
    headers = tma_auth(user_id=1, first_name="Анна", username="anna")
    async with api_client() as api:
        plans = (await api.get("/api/plans", headers=headers)).json()
        assert [(p["id"], p["name"], p["exercises"], p["last_done"]) for p in plans] == [
            (1, "Ноги", ["Присед", "Выпады"], None),
        ]
        started = (await api.post("/api/live", json={"sources": [{"user_id": 1, "plan_id": 1}]}, headers=headers)).json()
        assert [e["exercise"] for e in started["sessions"][0]["exercises"]] == ["Присед", "Выпады"]
        assert [s["weight_kg"] for s in started["sessions"][0]["exercises"][0]["last"]["sets"]] == [60.0]
