"""Spec 1, "Миграция данных": every exercise_entries row becomes `sets` rows in
workout_sets once, under meta key sets_from_entries; nothing is duplicated later."""
import logging

from sqlalchemy import text

from bot.db.base import engine, init_db
from conftest import texts, tma_auth


async def _sql(sql: str, **params) -> list[tuple]:
    async with engine.begin() as conn:
        result = await conn.execute(text(sql), params)
        return [tuple(r) for r in result.all()] if result.returns_rows else []


async def _old_workout() -> None:
    """A session written by the old bot: entries "sets × reps × weight", the same
    exercise twice (a heavier second block), and order values as the old code set them."""
    await _sql("DELETE FROM meta")  # the db fixture already ran the migration on an empty base
    await _sql("INSERT INTO users (id, first_name) VALUES (1, 'Старый')")
    await _sql(
        "INSERT INTO workout_sessions (id, user_id, started_at, finished_at, notes) "
        "VALUES (7, 1, '2026-03-01 10:00:00', '2026-03-01 11:00:00', 'Ноги')"
    )
    for entry_id, name, sets, reps, weight, order in [
        (100, "Присед", 3, 10, 60.0, 0),
        (101, "Выпады", 2, 12, 20.0, 1),
        (102, "Присед", 2, 5, 80.0, 2),
    ]:
        await _sql(
            'INSERT INTO exercise_entries (id, session_id, name, sets, reps, weight_kg, "order") '
            "VALUES (:id, 7, :name, :sets, :reps, :weight, :order)",
            id=entry_id, name=name, sets=sets, reps=reps, weight=weight, order=order,
        )


async def test_old_entries_become_one_row_per_set(db, caplog):
    await _old_workout()

    with caplog.at_level(logging.INFO, logger="bot.db.migrate"):
        await init_db()

    sets = await _sql(
        "SELECT exercise, set_no, weight_kg, reps, per_side, side, warmup, rpe, client_uid, created_at "
        "FROM workout_sets ORDER BY exercise DESC, set_no"
    )
    stamp = "2026-03-01 10:00:00.000000"
    assert sets == [
        ("Присед", 1, 60.0, 10, 0, None, 0, None, "legacy-100-1", stamp),
        ("Присед", 2, 60.0, 10, 0, None, 0, None, "legacy-100-2", stamp),
        ("Присед", 3, 60.0, 10, 0, None, 0, None, "legacy-100-3", stamp),
        # the second block of the same exercise continues the numbering
        ("Присед", 4, 80.0, 5, 0, None, 0, None, "legacy-102-1", stamp),
        ("Присед", 5, 80.0, 5, 0, None, 0, None, "legacy-102-2", stamp),
        ("Выпады", 1, 20.0, 12, 0, None, 0, None, "legacy-101-1", stamp),
        ("Выпады", 2, 20.0, 12, 0, None, 0, None, "legacy-101-2", stamp),
    ]
    assert await _sql('SELECT exercise, "order" FROM session_exercises ORDER BY "order"') == [
        ("Присед", 0), ("Выпады", 1),
    ]
    assert await _sql("SELECT key, value FROM meta") == [("sets_from_entries", "3 entries -> 7 sets")]
    assert "Data migration: 3 entries -> 7 sets" in caplog.messages
    # the old table is kept as it was
    assert await _sql("SELECT COUNT(*) FROM exercise_entries") == [(3,)]


async def test_second_start_does_not_duplicate(db, caplog):
    await _old_workout()
    await init_db()

    with caplog.at_level(logging.INFO, logger="bot.db.migrate"):
        await init_db()
        await init_db()

    assert await _sql("SELECT COUNT(*) FROM workout_sets") == [(7,)]
    assert await _sql("SELECT COUNT(*) FROM session_exercises") == [(2,)]
    assert not any(m.startswith("Data migration") for m in caplog.messages)


async def test_migrated_workout_reads_like_before(db, api, harness):
    await _old_workout()
    await init_db()

    sessions = (await api.get("/api/sessions", headers=tma_auth(1, "Старый"))).json()["sessions"]
    assert [(e["name"], e["sets"], e["reps"], e["weight_kg"]) for e in sessions[0]["exercises"]] == [
        ("Присед", 3, 10, 60.0), ("Присед", 2, 5, 80.0), ("Выпады", 2, 12, 20.0),
    ]
    assert len(sessions[0]["sets"]) == 7

    (history,) = texts(await harness.send(harness.user(1, "Старый"), "/history"))
    assert "• Присед: 60×10 ×3, 80×5 ×2\n    • Выпады: 20×12 ×2" in history
