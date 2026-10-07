"""Spec 2, workout API (/api/live): one unfinished session per participant, sets saved
idempotently by client_uid, "last time" from the last finished session, finish."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import func, select

from bot.db.models import SessionExercise, WorkoutSession, WorkoutSet
from conftest import ADMIN_ID, add_session, tma_auth

TRAINER = tma_auth(ADMIN_ID, "Тренер")
ANNA, BORIS = 11, 12
AS_ANNA, AS_BORIS = tma_auth(ANNA, "Анна"), tma_auth(BORIS, "Борис")


@pytest.fixture
async def people(api):
    for headers in (TRAINER, AS_ANNA, AS_BORIS):
        assert (await api.get("/api/auth/me", headers=headers)).status_code == 200


def _set(uid: str, exercise: str = "Присед", set_no: int = 1, **values) -> dict:
    return {"client_uid": uid, "exercise": exercise, "set_no": set_no, "weight_kg": 50, "reps": 10, **values}


async def _count(session_factory, model, *where) -> int:
    async with session_factory() as s:
        return (await s.execute(select(func.count()).select_from(model).where(*where))).scalar_one()


# --- POST /live ---------------------------------------------------------

async def test_start_alone_and_continue(api, people):
    created = await api.post("/api/live", json={}, headers=AS_ANNA)

    assert created.status_code == 201
    body = created.json()
    assert body["joint_id"] is None and body["started_at"].endswith("Z")
    assert [(s["user"]["id"], s["exercises"]) for s in body["sessions"]] == [(ANNA, [])]
    assert (await api.get("/api/live", headers=AS_ANNA)).json() == body


async def test_trainer_starts_a_joint_workout(api, people, session_factory):
    body = (await api.post("/api/live", json={"participants": [ADMIN_ID, ANNA, BORIS]}, headers=TRAINER)).json()

    assert body["joint_id"] is not None
    assert [s["user"]["first_name"] for s in body["sessions"]] == ["Тренер", "Анна", "Борис"]
    async with session_factory() as s:
        rows = (await s.execute(select(WorkoutSession).order_by(WorkoutSession.id))).scalars().all()
    assert {(r.joint_id, r.created_by, r.finished_at) for r in rows} == {(body["joint_id"], ADMIN_ID, None)}
    # the trainer sees everyone, a client only their own session
    assert len((await api.get("/api/live", headers=TRAINER)).json()["sessions"]) == 3
    anna_view = (await api.get("/api/live", headers=AS_ANNA)).json()
    assert [s["user"]["id"] for s in anna_view["sessions"]] == [ANNA]


async def test_trainer_can_log_a_client_without_training_himself(api, people):
    body = (await api.post("/api/live", json={"participants": [ANNA]}, headers=TRAINER)).json()

    assert body["joint_id"] is None
    assert (await api.get("/api/live", headers=TRAINER)).json()["sessions"][0]["user"]["id"] == ANNA


async def test_only_the_trainer_logs_other_people(api, people):
    response = await api.post("/api/live", json={"participants": [ANNA, BORIS]}, headers=AS_ANNA)
    assert response.status_code == 403


async def test_second_start_is_a_conflict_with_the_running_id(api, people):
    first = (await api.post("/api/live", json={}, headers=AS_ANNA)).json()

    again = await api.post("/api/live", json={}, headers=AS_ANNA)
    trainer_adds_anna = await api.post("/api/live", json={"participants": [ANNA]}, headers=TRAINER)

    running_id = first["sessions"][0]["session_id"]
    assert (again.status_code, again.json()["detail"]["session_id"]) == (409, running_id)
    assert (trainer_adds_anna.status_code, trainer_adds_anna.json()["detail"]["session_id"]) == (409, running_id)


async def test_start_from_a_previous_session_or_template(api, people, session_factory):
    old_id = await add_session(session_factory, ANNA, [
        {"exercise": "Присед", "weight_kg": 50, "reps": 10}, {"exercise": "Жим лёжа", "weight_kg": 40, "reps": 8},
    ])
    template = await api.post("/api/templates", json={"name": "Руки", "exercises": [
        {"name": "Подъём гантелей на бицепс", "sets": 3, "reps": 10, "weight_kg": 12},
    ]}, headers=AS_ANNA)

    from_session = (await api.post("/api/live", json={"source": {"session_id": old_id}}, headers=AS_ANNA)).json()
    assert [e["exercise"] for e in from_session["sessions"][0]["exercises"]] == ["Присед", "Жим лёжа"]
    assert [e["order"] for e in from_session["sessions"][0]["exercises"]] == [1, 2]
    assert from_session["sessions"][0]["exercises"][0]["sets"] == []  # planned only
    await api.post("/api/live/finish", headers=AS_ANNA)

    from_template = (await api.post(
        "/api/live", json={"source": {"template_id": template.json()["id"]}}, headers=AS_ANNA
    )).json()
    assert [e["exercise"] for e in from_template["sessions"][0]["exercises"]] == ["Подъём гантелей на бицепс"]


async def test_someone_elses_session_is_not_a_source_for_a_client(api, people, session_factory):
    boris_session = await add_session(session_factory, BORIS, [{"exercise": "Присед", "weight_kg": 90, "reps": 5}])

    response = await api.post("/api/live", json={"source": {"session_id": boris_session}}, headers=AS_ANNA)

    assert response.status_code == 404


# --- exercises of a session ---------------------------------------------

async def test_add_reorder_and_mark_exercises(api, people):
    sid = (await api.post("/api/live", json={}, headers=AS_ANNA)).json()["sessions"][0]["session_id"]
    for name in ("Присед", "Жим лёжа", "Выпады"):
        await api.post(f"/api/live/sessions/{sid}/exercises", json={"exercise": name}, headers=AS_ANNA)
    await api.post(f"/api/live/sessions/{sid}/sets", json=_set("a1", "Жим лёжа"), headers=AS_ANNA)

    reordered = await api.put(f"/api/live/sessions/{sid}/exercises", json=["Жим лёжа", "Присед"], headers=AS_ANNA)
    assert [(e["exercise"], e["order"]) for e in reordered.json()["exercises"]] == [("Жим лёжа", 1), ("Присед", 2)]

    blocked = await api.put(f"/api/live/sessions/{sid}/exercises", json=["Присед"], headers=AS_ANNA)
    assert blocked.status_code == 409 and blocked.json()["detail"]["exercises"] == ["Жим лёжа"]

    marked = await api.patch(
        f"/api/live/sessions/{sid}/exercises/Жим лёжа", json={"effort": "assisted", "note": "страховал"}, headers=AS_ANNA
    )
    assert (marked.json()["exercises"][0]["effort"], marked.json()["exercises"][0]["note"]) == ("assisted", "страховал")
    bad = await api.patch(f"/api/live/sessions/{sid}/exercises/Присед", json={"effort": "rpe9"}, headers=AS_ANNA)
    assert bad.status_code == 422


# --- sets ---------------------------------------------------------------

async def test_set_is_saved_once_per_client_uid(api, people, session_factory):
    sid = (await api.post("/api/live", json={}, headers=AS_ANNA)).json()["sessions"][0]["session_id"]

    first = await api.post(f"/api/live/sessions/{sid}/sets", json=_set("uid-1", per_side=True, side="R"), headers=AS_ANNA)
    retry = await api.post(f"/api/live/sessions/{sid}/sets", json=_set("uid-1", per_side=True, side="R"), headers=AS_ANNA)

    assert (first.status_code, retry.status_code) == (201, 200)
    assert retry.json() == first.json()
    assert first.json()["per_side"] is True and first.json()["side"] == "R"
    assert await _count(session_factory, WorkoutSet) == 1
    # the exercise was added to the session's list on the way
    live = (await api.get("/api/live", headers=AS_ANNA)).json()
    assert [e["exercise"] for e in live["sessions"][0]["exercises"]] == ["Присед"]


async def test_client_uid_of_another_workout_is_a_conflict(api, people, session_factory):
    anna_sid = (await api.post("/api/live", json={}, headers=AS_ANNA)).json()["sessions"][0]["session_id"]
    boris_sid = (await api.post("/api/live", json={}, headers=AS_BORIS)).json()["sessions"][0]["session_id"]
    await api.post(f"/api/live/sessions/{anna_sid}/sets", json=_set("shared"), headers=AS_ANNA)

    response = await api.post(f"/api/live/sessions/{boris_sid}/sets", json=_set("shared"), headers=AS_BORIS)

    assert response.status_code == 409


async def test_sets_are_edited_and_deleted_only_by_owner_or_trainer(api, people, session_factory):
    sid = (await api.post("/api/live", json={}, headers=AS_ANNA)).json()["sessions"][0]["session_id"]
    set_id = (await api.post(f"/api/live/sessions/{sid}/sets", json=_set("e1"), headers=AS_ANNA)).json()["id"]

    assert (await api.patch(f"/api/live/sets/{set_id}", json={"reps": 1}, headers=AS_BORIS)).status_code == 404
    assert (await api.delete(f"/api/live/sets/{set_id}", headers=AS_BORIS)).status_code == 404
    assert (await api.post(f"/api/live/sessions/{sid}/sets", json=_set("e2"), headers=AS_BORIS)).status_code == 404

    own = await api.patch(f"/api/live/sets/{set_id}", json={"reps": 8, "warmup": True}, headers=AS_ANNA)
    assert (own.json()["reps"], own.json()["warmup"]) == (8, True)
    by_trainer = await api.patch(f"/api/live/sets/{set_id}", json={"weight_kg": 52.5, "side": None}, headers=TRAINER)
    assert by_trainer.json()["weight_kg"] == 52.5
    assert (await api.patch(f"/api/live/sets/{set_id}", json={"reps": None}, headers=AS_ANNA)).status_code == 422

    assert (await api.delete(f"/api/live/sets/{set_id}", headers=AS_ANNA)).status_code == 204
    assert await _count(session_factory, WorkoutSet) == 0


async def test_marks_are_per_set(api, people, session_factory):
    sid = (await api.post("/api/live", json={}, headers=AS_ANNA)).json()["sessions"][0]["session_id"]
    first = (await api.post(f"/api/live/sessions/{sid}/sets", json=_set("m1", effort="easy", note="лёгкий"),
                            headers=AS_ANNA)).json()
    second = (await api.post(f"/api/live/sessions/{sid}/sets", json=_set("m2", set_no=2), headers=AS_ANNA)).json()
    assert (first["effort"], first["note"], second["effort"], second["note"]) == ("easy", "лёгкий", None, None)

    marked = (await api.patch(f"/api/live/sets/{second['id']}", json={"effort": "assisted", "note": "страховал"},
                              headers=AS_ANNA)).json()
    assert (marked["effort"], marked["note"]) == ("assisted", "страховал")
    cleared = (await api.patch(f"/api/live/sets/{first['id']}", json={"effort": None, "note": None},
                               headers=AS_ANNA)).json()
    assert (cleared["effort"], cleared["note"]) == (None, None)
    assert (await api.patch(f"/api/live/sets/{first['id']}", json={"effort": "hard"}, headers=AS_ANNA)).status_code == 422

    live = (await api.get("/api/live", headers=AS_ANNA)).json()
    sets = live["sessions"][0]["exercises"][0]["sets"]
    assert [(s["effort"], s["note"]) for s in sets] == [(None, None), ("assisted", "страховал")]


# --- last time ------------------------------------------------------------

async def test_last_is_from_the_last_finished_session_with_flags(api, people, session_factory):
    day = datetime(2026, 9, 25, 9, 0)
    await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 40, "reps": 10}], started_at=day - timedelta(days=7))
    await add_session(session_factory, ANNA, [
        {"exercise": "Присед", "weight_kg": 20, "reps": 10, "warmup": True},
        {"exercise": "Присед", "weight_kg": 25, "reps": 6, "per_side": True},
        {"exercise": "Выпады", "weight_kg": 10, "reps": 12, "side": "R"},
        {"exercise": "Выпады", "weight_kg": 10, "reps": 12, "side": "L"},
    ], started_at=day)
    await add_session(session_factory, ANNA, [{"exercise": "Жим лёжа", "weight_kg": 40, "reps": 8}], started_at=day + timedelta(days=2))
    # a later unfinished workout must not count as "last time"
    await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 99, "reps": 1}],
                      started_at=day + timedelta(days=3), finished=False)

    squat = (await api.get("/api/live/last", params={"exercise": "Присед"}, headers=AS_ANNA)).json()
    lunges = (await api.get("/api/live/last", params={"exercise": "Выпады", "user_id": ANNA}, headers=TRAINER)).json()

    assert squat == {"date": "2026-09-25", "sets": [
        {"weight_kg": 20.0, "per_side": False, "reps": 10, "side": None, "warmup": True},
        {"weight_kg": 25.0, "per_side": True, "reps": 6, "side": None, "warmup": False},
    ]}
    assert [s["side"] for s in lunges["sets"]] == ["R", "L"]
    assert (await api.get("/api/live/last", params={"exercise": "Тяга"}, headers=AS_ANNA)).json() is None
    forbidden = await api.get("/api/live/last", params={"exercise": "Присед", "user_id": ANNA}, headers=AS_BORIS)
    assert forbidden.status_code == 403


async def test_live_exercises_carry_last_time(api, people, session_factory):
    await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 55, "reps": 6, "per_side": True}],
                      started_at=datetime(2026, 9, 25, 9, 0))

    body = (await api.post("/api/live", json={"participants": [ANNA]}, headers=TRAINER)).json()
    sid = body["sessions"][0]["session_id"]
    added = await api.post(f"/api/live/sessions/{sid}/exercises", json={"exercise": "Присед"}, headers=TRAINER)

    (squat,) = added.json()["exercises"]
    assert squat["last"] == {"date": "2026-09-25", "sets": [
        {"weight_kg": 55.0, "per_side": True, "reps": 6, "side": None, "warmup": False},
    ]}


# --- finish ---------------------------------------------------------------

async def test_finish_closes_the_workout_and_drops_empty_sessions(api, people, session_factory):
    body = (await api.post("/api/live", json={"participants": [ADMIN_ID, ANNA, BORIS]}, headers=TRAINER)).json()
    trainer_sid, anna_sid, boris_sid = (s["session_id"] for s in body["sessions"])
    await api.post(f"/api/live/sessions/{anna_sid}/sets", json=_set("f1"), headers=TRAINER)
    await api.post(f"/api/live/sessions/{boris_sid}/sets", json=_set("f2", "Жим лёжа"), headers=TRAINER)

    finished = await api.post("/api/live/finish", headers=TRAINER)

    assert finished.json() == {"finished": [anna_sid, boris_sid], "deleted": [trainer_sid]}
    assert (await api.get("/api/live", headers=TRAINER)).json() is None
    assert await _count(session_factory, WorkoutSession, WorkoutSession.finished_at.is_(None)) == 0
    # the finished workout shows up in the client's history
    history = (await api.get("/api/sessions", headers=AS_ANNA)).json()["sessions"]
    assert [(s["exercise"], s["weight_kg"], s["reps"]) for s in history[0]["sets"]] == [("Присед", 50.0, 10)]
    assert [e["exercise"] for e in history[0]["exercises"]] == ["Присед"]
    assert (await api.post("/api/live/finish", headers=TRAINER)).status_code == 404


async def test_client_finishes_only_their_own_part(api, people, session_factory):
    body = (await api.post("/api/live", json={"participants": [ANNA, BORIS]}, headers=TRAINER)).json()
    anna_sid, boris_sid = (s["session_id"] for s in body["sessions"])
    await api.post(f"/api/live/sessions/{anna_sid}/sets", json=_set("c1"), headers=AS_ANNA)

    finished = await api.post("/api/live/finish", headers=AS_ANNA)

    assert finished.json() == {"finished": [anna_sid], "deleted": []}
    assert [s["session_id"] for s in (await api.get("/api/live", headers=TRAINER)).json()["sessions"]] == [boris_sid]


# --- removing an exercise, deleting the workout ---------------------------

async def test_remove_an_exercise_together_with_its_sets(api, people, session_factory):
    sid = (await api.post("/api/live", json={}, headers=AS_ANNA)).json()["sessions"][0]["session_id"]
    for name in ("Присед", "Жим лёжа", "Выпады"):
        await api.post(f"/api/live/sessions/{sid}/exercises", json={"exercise": name}, headers=AS_ANNA)
    await api.post(f"/api/live/sessions/{sid}/sets", json=_set("r1", "Жим лёжа"), headers=AS_ANNA)
    await api.post(f"/api/live/sessions/{sid}/sets", json=_set("r2", "Жим лёжа", set_no=2), headers=AS_ANNA)
    await api.post(f"/api/live/sessions/{sid}/sets", json=_set("r3", "Присед"), headers=AS_ANNA)

    assert (await api.delete(f"/api/live/sessions/{sid}/exercises/Жим лёжа", headers=AS_BORIS)).status_code == 404
    removed = await api.delete(f"/api/live/sessions/{sid}/exercises/Жим лёжа", headers=AS_ANNA)

    assert removed.status_code == 200
    assert [(e["exercise"], e["order"]) for e in removed.json()["exercises"]] == [("Присед", 1), ("Выпады", 2)]
    assert await _count(session_factory, WorkoutSet, WorkoutSet.exercise == "Жим лёжа") == 0
    assert await _count(session_factory, WorkoutSet, WorkoutSet.exercise == "Присед") == 1  # others keep theirs
    missing = await api.delete(f"/api/live/sessions/{sid}/exercises/Жим лёжа", headers=AS_ANNA)
    assert missing.status_code == 404


async def test_trainer_deletes_the_whole_workout_but_not_finished_ones(api, people, session_factory):
    earlier = await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 40, "reps": 10}])
    body = (await api.post("/api/live", json={"participants": [ADMIN_ID, ANNA, BORIS]}, headers=TRAINER)).json()
    for s in body["sessions"]:
        await api.post(f"/api/live/sessions/{s['session_id']}/sets", json=_set(f"d{s['session_id']}"), headers=TRAINER)

    response = await api.delete("/api/live", headers=TRAINER)

    assert response.status_code == 204
    assert (await api.get("/api/live", headers=TRAINER)).json() is None
    async with session_factory() as s:
        left = (await s.execute(select(WorkoutSession.id))).scalars().all()
    assert left == [earlier]  # the finished workout is untouched
    assert await _count(session_factory, WorkoutSet) == 1  # only its set is left
    assert await _count(session_factory, SessionExercise) == 1
    assert (await api.delete("/api/live", headers=TRAINER)).status_code == 404


async def test_client_deletes_only_their_own_part(api, people, session_factory):
    body = (await api.post("/api/live", json={"participants": [ANNA, BORIS]}, headers=TRAINER)).json()
    anna_sid, boris_sid = (s["session_id"] for s in body["sessions"])
    await api.post(f"/api/live/sessions/{anna_sid}/sets", json=_set("c1"), headers=AS_ANNA)

    assert (await api.delete("/api/live", headers=AS_ANNA)).status_code == 204

    assert (await api.get("/api/live", headers=AS_ANNA)).json() is None
    still = (await api.get("/api/live", headers=TRAINER)).json()
    assert [s["session_id"] for s in still["sessions"]] == [boris_sid]
    assert await _count(session_factory, WorkoutSet) == 0
