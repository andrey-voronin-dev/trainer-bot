"""Item: the dialog state survives a restart, and unfinished workouts never land in
the database (the bot keeps a draft; the Mini App saves a workout in one request)."""
from datetime import datetime, timedelta

import pytest
from aiogram.fsm.storage.base import StorageKey
from aiogram.methods import EditMessageText
from sqlalchemy import func, select

from bot.db.models import FsmRecord, SessionExercise, WorkoutSession, WorkoutSet
from bot.fsm_storage import DbStorage
from bot.keyboards.inline import WorkoutAction
from conftest import texts, tma_auth

FINISH = WorkoutAction(action="finish").pack()
ADD_MORE = WorkoutAction(action="add_more").pack()


async def _count(session_factory, model) -> int:
    async with session_factory() as s:
        return (await s.execute(select(func.count()).select_from(model))).scalar_one()


async def _enter_exercise(harness, user, name: str, sets: str, reps: str, weight: str) -> None:
    for step in (name, sets, reps, weight):
        await harness.send(user, step)


# --- Bot -----------------------------------------------------------------

async def test_workout_draft_survives_restarts_and_is_saved_on_finish(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/newworkout")
    await harness.send(user, "Ноги")
    await _enter_exercise(harness, user, "Присед", "3", "10", "80")

    await harness.restart()
    assert await harness.state(user) == "WorkoutFSM:asking_to_add_more"
    assert await _count(session_factory, WorkoutSession) == 0  # still a draft

    await harness.click(user, ADD_MORE)
    for step in ("Жим", "4", "8"):
        await harness.send(user, step)
    await harness.restart()  # in the middle of an exercise
    await harness.send(user, "60")

    await harness.restart()
    (done, _menu) = texts(await harness.click(user, FINISH))
    assert "Записано упражнений: 2" in done

    async with session_factory() as s:
        (ws,) = (await s.execute(select(WorkoutSession))).scalars().all()
        sets = (await s.execute(select(WorkoutSet).order_by(WorkoutSet.id))).scalars().all()
        listed = (await s.execute(select(SessionExercise).order_by(SessionExercise.order))).scalars().all()
    assert ws.notes == "Ноги"
    assert ws.finished_at is not None and ws.started_at <= ws.finished_at
    assert [(se.exercise, se.order) for se in listed] == [("Присед", 1), ("Жим", 2)]
    assert [(x.exercise, x.set_no, x.reps, x.weight_kg) for x in sets] == [
        ("Присед", 1, 10, 80.0), ("Присед", 2, 10, 80.0), ("Присед", 3, 10, 80.0),
        ("Жим", 1, 8, 60.0), ("Жим", 2, 8, 60.0), ("Жим", 3, 8, 60.0), ("Жим", 4, 8, 60.0),
    ]
    assert await harness.state(user) is None
    assert await _count(session_factory, FsmRecord) == 0


async def test_cancelled_workout_leaves_nothing_in_db(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/newworkout")
    await harness.send(user, "/skip")
    await _enter_exercise(harness, user, "Присед", "3", "10", "80")

    (reply,) = texts(await harness.send(user, "/cancel"))

    assert reply == "Отменено."
    assert await _count(session_factory, WorkoutSession) == 0
    assert await _count(session_factory, WorkoutSet) == 0
    assert await _count(session_factory, SessionExercise) == 0
    assert await _count(session_factory, FsmRecord) == 0


async def test_new_workout_does_not_drop_an_unsaved_one(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/newworkout")
    await harness.send(user, "/skip")
    await _enter_exercise(harness, user, "Присед", "3", "10", "80")

    for attempt in ("💪 Новая тренировка", "/newworkout"):
        (reply,) = texts(await harness.send(user, attempt))
        assert "ещё не сохранена" in reply
        assert await harness.state(user) == "WorkoutFSM:asking_to_add_more"

    await harness.click(user, FINISH)
    async with session_factory() as s:
        assert (await s.execute(select(WorkoutSet.exercise).distinct())).scalars().all() == ["Присед"]


async def test_failed_finish_keeps_the_draft_and_saves_nothing(harness, session_factory, monkeypatch):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/newworkout")
    await harness.send(user, "/skip")
    await _enter_exercise(harness, user, "Присед", "3", "10", "80")

    # Telegram fails after the workout was written and the draft cleared.
    record = harness.session.make_request

    async def telegram_down(bot, method, timeout=None):
        if isinstance(method, EditMessageText):
            raise RuntimeError("Telegram is unreachable")
        return await record(bot, method, timeout)

    monkeypatch.setattr(harness.session, "make_request", telegram_down)
    with pytest.raises(RuntimeError):
        await harness.click(user, FINISH)

    # The insert and state.clear() were one transaction and were rolled back together.
    assert await harness.state(user) == "WorkoutFSM:asking_to_add_more"
    assert await _count(session_factory, WorkoutSession) == 0

    monkeypatch.undo()
    await harness.click(user, FINISH)
    assert await _count(session_factory, WorkoutSession) == 1
    assert await harness.state(user) is None


async def test_bodyweight_input_survives_restart(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    await harness.restart()
    (reply,) = texts(await harness.send(user, "81,5"))

    assert "81.5 кг" in reply
    assert await harness.state(user) is None


async def test_storage_keeps_chats_apart_and_removes_cleared_rows(session_factory):
    storage = DbStorage(session_factory)
    alice = StorageKey(bot_id=1, chat_id=10, user_id=10)
    bob = StorageKey(bot_id=1, chat_id=20, user_id=20)

    await storage.set_state(alice, "WorkoutFSM:waiting_for_sets")
    await storage.update_data(alice, {"exercises": [{"name": "Жим лёжа"}]})
    await storage.set_state(bob, "BodyWeightFSM:waiting_for_weight")

    fresh = DbStorage(session_factory)  # e.g. after a restart
    assert await fresh.get_state(alice) == "WorkoutFSM:waiting_for_sets"
    assert await fresh.get_data(alice) == {"exercises": [{"name": "Жим лёжа"}]}
    assert await fresh.get_data(bob) == {}

    await fresh.set_state(alice, None)
    await fresh.set_data(alice, {})
    assert await fresh.get_state(alice) is None
    assert await _count(session_factory, FsmRecord) == 1  # only bob's row is left


# --- Mini App --------------------------------------------------------------

async def test_mini_app_saves_a_whole_workout_in_one_request(api, session_factory):
    response = await api.post(
        "/api/sessions",
        json={
            "notes": "Спина",
            "duration_min": 45,
            "exercises": [
                {"name": "Тяга", "sets": 4, "reps": 8, "weight_kg": 100},
                {"name": "Подтягивания", "sets": 3, "reps": 10, "weight_kg": 0},
            ],
        },
        headers=tma_auth(user_id=5),
    )

    assert response.status_code == 201
    body = response.json()
    assert [e["name"] for e in body["exercises"]] == ["Тяга", "Подтягивания"]
    started = datetime.fromisoformat(body["started_at"])
    finished = datetime.fromisoformat(body["finished_at"])
    assert abs((finished - started) - timedelta(minutes=45)) < timedelta(seconds=1)
    async with session_factory() as s:
        assert (await s.execute(select(WorkoutSession.finished_at))).scalar_one() is not None


async def test_invalid_workout_from_mini_app_is_not_saved_at_all(api, session_factory):
    response = await api.post(
        "/api/sessions",
        json={"exercises": [
            {"name": "Тяга", "sets": 4, "reps": 8, "weight_kg": 100},
            {"name": "Брак", "sets": 0, "reps": 8, "weight_kg": 100},
        ]},
        headers=tma_auth(user_id=5),
    )

    assert response.status_code == 422
    assert await _count(session_factory, WorkoutSession) == 0
    assert await _count(session_factory, WorkoutSet) == 0


async def test_api_cannot_create_unfinished_sessions(api, session_factory):
    headers = tma_auth(user_id=5)
    # What an old cached Mini App sends first: notes only.
    created = await api.post("/api/sessions", json={"notes": "старый клиент"}, headers=headers)
    assert created.status_code == 201
    assert created.json()["finished_at"] is not None

    finish = await api.post(f"/api/sessions/{created.json()['id']}/finish", json={}, headers=headers)
    assert finish.status_code in (404, 405)  # the separate "finish" step is gone
    async with session_factory() as s:
        unfinished = (await s.execute(
            select(func.count()).select_from(WorkoutSession).where(WorkoutSession.finished_at.is_(None))
        )).scalar_one()
    assert unfinished == 0
