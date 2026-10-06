"""Import from the external base (trena-import v1): past workouts and weight for the app's
history. Days already in the bot win; the same file twice adds nothing."""
import json
from datetime import datetime

import pytest
from sqlalchemy import func, select

from bot.db.models import BodyWeightEntry, User, WorkoutSession, WorkoutSet
from bot.importer import ImportFileError, parse, report, run_import
from conftest import ADMIN_ID

ILYA = 21
MAKS = 22


def _file(people) -> dict:
    return parse(json.dumps({"format": "trena-import", "version": 1, "people": people}).encode())


def _ilya(workouts=None, weights=None) -> dict:
    return {"tg_id": ILYA, "who": "Илья", "workouts": workouts or [], "weights": weights or []}


DAY1 = {"date": "2026-09-01", "start": "18:30", "end": "21:50", "sets": [
    {"exercise": "Присед", "set": 1, "weight": 70, "reps": 6},
    {"exercise": "Присед", "set": 2, "weight": 70, "reps": 6, "rpe": 8},
    {"exercise": "Сгибание рук", "set": 1, "weight": 10, "reps": 10, "side": "R"},
    {"exercise": "Сгибание рук", "set": 1, "weight": 7, "reps": 10, "side": "L"},
]}


async def _people(session_factory):
    async with session_factory() as s:
        s.add_all([User(id=ADMIN_ID, first_name="Тренер"), User(id=ILYA, first_name="Илья"),
                   User(id=MAKS, first_name="m", username="Maks_K")])
        await s.commit()


async def test_workout_and_weight_are_written(session_factory):
    await _people(session_factory)
    async with session_factory() as s:
        results = await run_import(s, _file([_ilya([DAY1], [{"date": "2026-09-01", "kg": 80.5}])]), ADMIN_ID)
    assert (results[0].workouts, results[0].sets, results[0].weights) == (1, 4, 1)
    async with session_factory() as s:
        ws = (await s.scalars(select(WorkoutSession))).one()
        # 18:30 and 21:50 Moscow are 15:30 and 18:50 UTC
        assert (ws.started_at, ws.finished_at) == (datetime(2026, 9, 1, 15, 30), datetime(2026, 9, 1, 18, 50))
        assert ws.user_id == ILYA and ws.created_by == ADMIN_ID and ws.kind == "strength"
        sets = (await s.scalars(select(WorkoutSet).order_by(WorkoutSet.id))).all()
        assert [(x.exercise, x.set_no, x.weight_kg, x.reps, x.side, x.rpe, x.per_side) for x in sets] == [
            ("Присед", 1, 70, 6, None, None, False),
            ("Присед", 2, 70, 6, None, 8, False),
            ("Сгибание рук", 1, 10, 10, "R", None, False),
            ("Сгибание рук", 1, 7, 10, "L", None, False),
        ]
        weight = (await s.scalars(select(BodyWeightEntry))).one()
        assert weight.weight_kg == 80.5 and weight.logged_at == datetime(2026, 9, 1, 4, 0)


async def test_the_same_file_twice_adds_nothing(session_factory):
    await _people(session_factory)
    data = _file([_ilya([DAY1], [{"date": "2026-09-01", "kg": 80.5}])])
    for _ in range(2):
        async with session_factory() as s:
            results = await run_import(s, data, ADMIN_ID)
    assert results[0].workouts == 0 and results[0].skipped_days == ["2026-09-01"] and results[0].skipped_weights == 1
    async with session_factory() as s:
        assert await s.scalar(select(func.count()).select_from(WorkoutSet)) == 4


async def test_a_day_entered_in_the_bot_wins(session_factory):
    await _people(session_factory)
    async with session_factory() as s:
        # boxing on 1 Sep at 23:30 Moscow = 20:30 UTC, entered in the bot
        s.add(WorkoutSession(user_id=ILYA, started_at=datetime(2026, 9, 1, 20, 30),
                             finished_at=datetime(2026, 9, 1, 21, 30), kind="boxing"))
        await s.commit()
        results = await run_import(s, _file([_ilya([DAY1])]), ADMIN_ID)
    assert results[0].workouts == 0 and results[0].skipped_days == ["2026-09-01"]


async def test_found_by_username_or_reported_missing(session_factory):
    await _people(session_factory)
    people = [{"username": "@maks_k", "who": "Макс", "weights": [{"date": "2026-10-01", "kg": 71.6}]},
              {"tg_id": 777, "who": "Новый", "weights": [{"date": "2026-10-01", "kg": 70}]}]
    async with session_factory() as s:
        results = await run_import(s, _file(people), ADMIN_ID)
    assert results[0].weights == 1 and not results[1].found
    text = report(results)
    assert "Макс — тренировок 0, подходов 0, замеров веса 1" in text
    assert "Новый — нет в боте" in text
    async with session_factory() as s:
        assert (await s.scalars(select(BodyWeightEntry.user_id))).all() == [MAKS]


async def test_a_broken_entry_writes_nothing(session_factory):
    await _people(session_factory)
    bad = dict(DAY1, date="2026-09-02", sets=[{"exercise": "Присед", "set": 1, "weight": 70}])  # no reps
    async with session_factory() as s:
        with pytest.raises(ImportFileError):
            await run_import(s, _file([_ilya([DAY1, bad])]), ADMIN_ID)
    async with session_factory() as s:
        assert await s.scalar(select(func.count()).select_from(WorkoutSession)) == 0


@pytest.mark.parametrize("raw", [b"not json", b'{"format": "trena-export", "version": 1}',
                                 b'{"format": "trena-import", "version": 2, "people": []}'])
def test_not_an_import_file(raw):
    with pytest.raises(ImportFileError):
        parse(raw)
