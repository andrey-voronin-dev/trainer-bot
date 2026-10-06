"""Plans (PR E): everyone's own named lists of exercises in the old template tables, a queue
of them per person, and a start where each participant has their own source."""
from datetime import datetime

import pytest
from sqlalchemy import select

from bot.db.models import TemplateExercise, WorkoutSession
from conftest import ADMIN_ID, add_session, tma_auth

TRAINER = tma_auth(ADMIN_ID, "Тренер")
ANNA, BORIS = 11, 12
AS_ANNA, AS_BORIS = tma_auth(ANNA, "Анна"), tma_auth(BORIS, "Борис")


@pytest.fixture
async def people(api):
    for headers in (TRAINER, AS_ANNA, AS_BORIS):
        assert (await api.get("/api/auth/me", headers=headers)).status_code == 200


async def _plan(api, headers, name: str, exercises: list[str], user_id: int | None = None) -> int:
    body = {"name": name, "exercises": exercises} | ({"user_id": user_id} if user_id else {})
    response = await api.post("/api/plans", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def _queue(api, headers, user_id: int | None = None) -> list[tuple[str, str | None]]:
    url = "/api/plans" + (f"?user_id={user_id}" if user_id else "")
    response = await api.get(url, headers=headers)
    assert response.status_code == 200, response.text
    return [(p["name"], p["last_done"]) for p in response.json()]


async def _plan_ids(session_factory) -> dict[int, int | None]:
    async with session_factory() as s:
        return dict((await s.execute(select(WorkoutSession.id, WorkoutSession.plan_id))).all())


def _squat(weight: float = 60) -> list[dict]:
    return [{"exercise": "Присед", "weight_kg": weight, "reps": 5}]


# --- plans and the queue ------------------------------------------------

async def test_a_plan_is_a_name_and_exercises_in_order(api, people, session_factory):
    created = await api.post("/api/plans", json={
        "name": "  Ноги  ", "exercises": ["Присед", " Выпады ", "Присед", "Жим ногами"],
    }, headers=AS_ANNA)

    assert created.status_code == 201
    plan = created.json()
    assert (plan["user_id"], plan["name"], plan["exercises"], plan["last_done"]) == (
        ANNA, "Ноги", ["Присед", "Выпады", "Жим ногами"], None,
    )
    # sets, reps and weight are not part of a plan
    async with session_factory() as s:
        rows = (await s.execute(select(TemplateExercise).order_by(TemplateExercise.order))).scalars().all()
    assert [(r.name, r.order, r.sets, r.reps, r.weight_kg) for r in rows] == [
        ("Присед", 1, 0, 0, 0), ("Выпады", 2, 0, 0, 0), ("Жим ногами", 3, 0, 0, 0),
    ]

    edited = await api.put(f"/api/plans/{plan['id']}", json={"name": "Низ", "exercises": ["Выпады", "Присед"]},
                           headers=AS_ANNA)
    assert (edited.json()["name"], edited.json()["exercises"]) == ("Низ", ["Выпады", "Присед"])
    assert await _queue(api, AS_ANNA) == [("Низ", None)]

    for bad in ({"name": " ", "exercises": ["Присед"]}, {"name": "Пусто", "exercises": []}):
        assert (await api.post("/api/plans", json=bad, headers=AS_ANNA)).status_code == 422


async def test_queue_never_done_first_then_done_longest_ago(api, people, session_factory):
    a = await _plan(api, AS_ANNA, "A", ["Присед"])
    b = await _plan(api, AS_ANNA, "B", ["Жим лёжа"])
    c = await _plan(api, AS_ANNA, "C", ["Тяга в наклоне"])
    await _plan(api, AS_ANNA, "D", ["Подтягивания"])
    by_a = await add_session(session_factory, ANNA, _squat(), started_at=datetime(2026, 9, 10, 15), plan_id=a)
    await add_session(session_factory, ANNA, _squat(), started_at=datetime(2026, 9, 5, 15), plan_id=b)
    # none of these count: someone else's workout, one in progress, a boxing note
    await add_session(session_factory, BORIS, _squat(), started_at=datetime(2026, 9, 20, 15), plan_id=b)
    await add_session(session_factory, ANNA, _squat(), started_at=datetime(2026, 9, 21, 15), plan_id=c, finished=False)
    await add_session(session_factory, ANNA, [], started_at=datetime(2026, 9, 22, 15), plan_id=c, kind="boxing")

    assert await _queue(api, AS_ANNA) == [("C", None), ("D", None), ("B", "2026-09-05"), ("A", "2026-09-10")]

    # a deleted workout no longer counts: A was never done again
    assert (await api.delete(f"/api/sessions/{by_a}", headers=AS_ANNA)).status_code == 200
    assert await _queue(api, AS_ANNA) == [("A", None), ("C", None), ("D", None), ("B", "2026-09-05")]


async def test_last_done_is_the_moscow_date_of_the_last_workout(api, people, session_factory):
    plan = await _plan(api, AS_ANNA, "Ноги", ["Присед"])
    await add_session(session_factory, ANNA, _squat(), started_at=datetime(2026, 9, 1, 15), plan_id=plan)
    await add_session(session_factory, ANNA, _squat(), started_at=datetime(2026, 9, 29, 21, 30), plan_id=plan)

    assert await _queue(api, AS_ANNA) == [("Ноги", "2026-09-30")]  # 21:30 UTC is already 30 Sep in Moscow


async def test_old_templates_are_plans(api, people):
    old = await api.post("/api/templates", json={"name": "Руки", "exercises": [
        {"name": "Подъём гантелей на бицепс", "sets": 3, "reps": 10, "weight_kg": 12},
    ]}, headers=AS_ANNA)

    (plan,) = (await api.get("/api/plans", headers=AS_ANNA)).json()
    assert (plan["id"], plan["name"], plan["exercises"]) == (old.json()["id"], "Руки", ["Подъём гантелей на бицепс"])


# --- start with a source per participant --------------------------------

async def test_each_participant_starts_from_their_own_source(api, people, session_factory):
    trainer_plan = await _plan(api, TRAINER, "Грудь", ["Жим лёжа", "Тяга в наклоне"])
    anna_plan = await _plan(api, AS_ANNA, "Ноги", ["Присед", "Выпады"])
    boris_plan = await _plan(api, AS_BORIS, "Спина", ["Подтягивания"])
    boris_last = await add_session(session_factory, BORIS, [{"exercise": "Подтягивания", "weight_kg": 0, "reps": 8}],
                                   started_at=datetime(2026, 9, 30, 15), plan_id=boris_plan)
    await add_session(session_factory, ANNA, _squat(70), started_at=datetime(2026, 9, 28, 15))

    started = await api.post("/api/live", json={
        "participants": [ADMIN_ID, ANNA, BORIS],
        "sources": [
            {"user_id": ADMIN_ID, "plan_id": trainer_plan},
            {"user_id": ANNA, "plan_id": anna_plan},
            {"user_id": BORIS, "session_id": boris_last},
        ],
    }, headers=TRAINER)

    assert started.status_code == 201, started.text
    sessions = {s["user"]["id"]: s for s in started.json()["sessions"]}
    assert {uid: [e["exercise"] for e in s["exercises"]] for uid, s in sessions.items()} == {
        ADMIN_ID: ["Жим лёжа", "Тяга в наклоне"], ANNA: ["Присед", "Выпады"], BORIS: ["Подтягивания"],
    }
    # sets are planned from each person's own last time, not from the plan
    squat = sessions[ANNA]["exercises"][0]
    assert (squat["sets"], [s["weight_kg"] for s in squat["last"]["sets"]]) == ([], [70.0])
    plan_ids = await _plan_ids(session_factory)
    assert {uid: plan_ids[s["session_id"]] for uid, s in sessions.items()} == {
        ADMIN_ID: trainer_plan, ANNA: anna_plan, BORIS: boris_plan,  # Boris: inherited from the workout
    }


async def test_participant_without_a_source_starts_empty(api, people, session_factory):
    anna_plan = await _plan(api, AS_ANNA, "Ноги", ["Присед"])

    started = (await api.post("/api/live", json={
        "participants": [ANNA, BORIS], "sources": [{"user_id": ANNA, "plan_id": anna_plan}, {"user_id": BORIS}],
    }, headers=TRAINER)).json()

    assert [(s["user"]["id"], [e["exercise"] for e in s["exercises"]]) for s in started["sessions"]] == [
        (ANNA, ["Присед"]), (BORIS, []),
    ]
    plan_ids = await _plan_ids(session_factory)
    assert [plan_ids[s["session_id"]] for s in started["sessions"]] == [anna_plan, None]


async def test_old_single_source_still_works_and_sets_the_plan(api, people, session_factory):
    plan = await _plan(api, AS_ANNA, "Ноги", ["Присед", "Выпады"])

    from_plan = (await api.post("/api/live", json={"source": {"template_id": plan}}, headers=AS_ANNA)).json()
    assert [e["exercise"] for e in from_plan["sessions"][0]["exercises"]] == ["Присед", "Выпады"]
    sid = from_plan["sessions"][0]["session_id"]
    await api.post(f"/api/live/sessions/{sid}/sets", json={
        "client_uid": "u1", "exercise": "Присед", "set_no": 1, "weight_kg": 60, "reps": 5,
    }, headers=AS_ANNA)
    await api.post("/api/live/finish", headers=AS_ANNA)

    from_session = (await api.post("/api/live", json={"source": {"session_id": sid}}, headers=AS_ANNA)).json()
    plan_ids = await _plan_ids(session_factory)
    assert (plan_ids[sid], plan_ids[from_session["sessions"][0]["session_id"]]) == (plan, plan)
    assert (await _queue(api, AS_ANNA))[0][1] is not None  # the finished one counts for the plan


@pytest.mark.parametrize("body", [
    {"participants": [ANNA], "sources": [{"user_id": BORIS}]},  # not a participant
    {"participants": [ANNA], "sources": [{"user_id": ANNA}, {"user_id": ANNA}]},
    {"participants": [ANNA], "sources": [{"user_id": ANNA, "plan_id": 1, "session_id": 1}]},
    {"participants": [ANNA], "sources": [], "source": {"session_id": 1}},
])
async def test_malformed_sources_are_rejected(api, people, body):
    assert (await api.post("/api/live", json=body, headers=TRAINER)).status_code == 422


# --- who may do what ----------------------------------------------------

async def test_a_client_sees_and_changes_only_their_own_plans(api, people, session_factory):
    boris_plan = await _plan(api, AS_BORIS, "Спина", ["Подтягивания"])
    boris_session = await add_session(session_factory, BORIS, _squat(), plan_id=boris_plan)

    assert (await api.get(f"/api/plans?user_id={BORIS}", headers=AS_ANNA)).status_code == 403
    assert (await api.post("/api/plans", json={"user_id": BORIS, "name": "X", "exercises": ["Присед"]},
                           headers=AS_ANNA)).status_code == 403
    assert (await api.put(f"/api/plans/{boris_plan}", json={"name": "X", "exercises": ["Присед"]},
                          headers=AS_ANNA)).status_code == 404
    assert (await api.delete(f"/api/plans/{boris_plan}", headers=AS_ANNA)).status_code == 404
    assert await _queue(api, AS_ANNA) == []  # Boris's plan is not in Anna's list
    for source in ({"plan_id": boris_plan}, {"session_id": boris_session}):
        start = await api.post("/api/live", json={"sources": [{"user_id": ANNA, **source}]}, headers=AS_ANNA)
        assert start.status_code == 404
    assert (await api.post("/api/live", json={"participants": [ANNA, BORIS], "sources": []},
                           headers=AS_ANNA)).status_code == 403
    assert await _queue(api, AS_BORIS) == [("Спина", "2026-01-01")]  # untouched


async def test_the_trainer_manages_and_uses_anyones_plans(api, people, session_factory):
    made_by_trainer = await _plan(api, TRAINER, "Ноги", ["Присед"], user_id=ANNA)
    own = await _plan(api, AS_ANNA, "Руки", ["Подъём гантелей на бицепс"])

    assert await _queue(api, TRAINER, user_id=ANNA) == [("Ноги", None), ("Руки", None)]
    assert await _queue(api, TRAINER) == []  # the trainer's own list is separate
    edited = await api.put(f"/api/plans/{own}", json={"name": "Бицепс", "exercises": ["Молотки"]}, headers=TRAINER)
    assert (edited.status_code, edited.json()["user_id"]) == (200, ANNA)
    assert (await api.delete(f"/api/plans/{made_by_trainer}", headers=TRAINER)).status_code == 204
    assert await _queue(api, AS_ANNA) == [("Бицепс", None)]
    assert (await api.get("/api/plans?user_id=777", headers=TRAINER)).status_code == 404

    started = await api.post("/api/live", json={
        "participants": [ANNA], "sources": [{"user_id": ANNA, "plan_id": own}],
    }, headers=TRAINER)
    assert [e["exercise"] for e in started.json()["sessions"][0]["exercises"]] == ["Молотки"]


# --- deleting a plan ----------------------------------------------------

async def test_deleting_a_plan_keeps_its_workouts_without_the_link(api, people, session_factory):
    plan = await _plan(api, AS_ANNA, "Ноги", ["Присед"])
    done = await add_session(session_factory, ANNA, _squat(), plan_id=plan)
    old_template = (await api.post("/api/templates", json={"name": "Руки", "exercises": [
        {"name": "Молотки", "sets": 3, "reps": 10, "weight_kg": 12},
    ]}, headers=AS_ANNA)).json()["id"]
    by_template = await add_session(session_factory, ANNA, _squat(), plan_id=old_template)

    assert (await api.delete(f"/api/plans/{plan}", headers=AS_ANNA)).status_code == 204
    assert (await api.delete(f"/api/templates/{old_template}", headers=AS_ANNA)).status_code == 204

    assert await _plan_ids(session_factory) == {done: None, by_template: None}
    # SQLite may give a new plan the freed id: it must not inherit the old workouts
    await _plan(api, AS_ANNA, "Спина", ["Подтягивания"])
    assert await _queue(api, AS_ANNA) == [("Спина", None)]
