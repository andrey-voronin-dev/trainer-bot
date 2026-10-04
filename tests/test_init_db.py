"""Spec 1, "Старые данные не переносятся": the bot starts on an empty database file and
create_all builds every table; a second start changes nothing (no code wipes or
rewrites data on start-up)."""
from datetime import datetime

from sqlalchemy import text

from bot.db.base import engine, init_db
from bot.db.migrate import upgrade_schema
from bot.db.models import Base

TABLES = {
    "users", "workout_sessions", "workout_sets", "session_exercises", "custom_exercises",
    "bodyweight_entries", "bookings", "workout_templates", "template_exercises", "fsm_states",
}


async def _schema() -> list[tuple]:
    async with engine.connect() as conn:
        rows = await conn.execute(text("SELECT type, name, sql FROM sqlite_master ORDER BY type, name"))
        return [tuple(r) for r in rows.all()]


async def _rows(sql: str) -> list[tuple]:
    async with engine.connect() as conn:
        return [tuple(r) for r in (await conn.execute(text(sql))).all()]


async def _empty_database() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    assert [name for type_, name, _ in await _schema() if type_ == "table"] == []


async def test_start_on_empty_database_creates_all_tables():
    await _empty_database()
    try:
        await init_db()

        tables = {name for type_, name, _ in await _schema() if type_ == "table"}
        indexes = {name for type_, name, _ in await _schema() if type_ == "index"}
        assert tables == TABLES  # no exercise_entries, no meta
        assert {"ix_workout_sets_session_id", "ix_workout_sessions_joint_id", "uq_booking_active_slot"} <= indexes
    finally:
        await engine.dispose()


async def test_second_start_changes_nothing():
    await _empty_database()
    try:
        await init_db()
        async with engine.begin() as conn:
            await conn.execute(text("INSERT INTO users (id, first_name) VALUES (1, 'Анна')"))
            await conn.execute(text(
                "INSERT INTO workout_sessions (id, user_id, started_at, finished_at) "
                "VALUES (5, 1, :t, NULL)"), {"t": datetime(2026, 10, 4, 10, 0)})
            await conn.execute(text(
                "INSERT INTO workout_sets (session_id, exercise, set_no, weight_kg, per_side, reps, warmup, "
                "client_uid, created_at, updated_at) VALUES (5, 'Присед', 1, 50, 0, 10, 0, 'u1', :t, :t)"),
                {"t": datetime(2026, 10, 4, 10, 5)})
        schema_before = await _schema()

        await init_db()
        await init_db()

        assert await _schema() == schema_before
        async with engine.begin() as conn:
            assert await conn.run_sync(upgrade_schema, Base.metadata) == []
        # an unfinished workout and its set survive restarts untouched
        assert await _rows("SELECT id, finished_at FROM workout_sessions") == [(5, None)]
        assert await _rows("SELECT client_uid, weight_kg FROM workout_sets") == [("u1", 50.0)]
    finally:
        await engine.dispose()
