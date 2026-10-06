"""Boxing and other workouts recorded as a note: saved finished, without sets, one per
participant with a shared joint_id; they show in the history as «Бокс — текст» and
never count towards volume or records."""
from datetime import datetime, timedelta
from html import escape

import pytest
from sqlalchemy import select

from bot.db import queries
from bot.db.models import WorkoutSession
from conftest import ADMIN_ID, EVIL, add_session, assert_telegram_html, texts, tma_auth

TRAINER = tma_auth(ADMIN_ID, "Тренер")
ANNA = 11
AS_ANNA = tma_auth(ANNA, "Анна")


@pytest.fixture
async def people(api):
    for headers in (TRAINER, AS_ANNA):
        assert (await api.get("/api/auth/me", headers=headers)).status_code == 200


async def _sessions(session_factory) -> list[WorkoutSession]:
    async with session_factory() as s:
        return list((await s.execute(select(WorkoutSession).order_by(WorkoutSession.id))).scalars().all())


async def test_trainer_records_boxing_for_two_people(api, people, session_factory):
    response = await api.post("/api/sessions/note", headers=TRAINER, json={
        "participants": [ADMIN_ID, ANNA], "kind": "boxing", "notes": "  3 раунда на мешке\nспарринг 2×3 мин  ",
    })

    assert response.status_code == 201
    body = response.json()
    assert [(s["user_id"], s["kind"], s["notes"], s["sets"]) for s in body] == [
        (ADMIN_ID, "boxing", "3 раунда на мешке\nспарринг 2×3 мин", []),
        (ANNA, "boxing", "3 раунда на мешке\nспарринг 2×3 мин", []),
    ]
    trainer_ws, anna_ws = await _sessions(session_factory)
    assert trainer_ws.joint_id is not None and trainer_ws.joint_id == anna_ws.joint_id
    assert {ws.created_by for ws in (trainer_ws, anna_ws)} == {ADMIN_ID}
    assert all(ws.finished_at is not None for ws in (trainer_ws, anna_ws))  # saved finished right away
    assert (await api.get("/api/live", headers=TRAINER)).json() is None  # not a workout in progress


async def test_client_records_only_themselves(api, people, session_factory):
    alone = await api.post("/api/sessions/note", headers=AS_ANNA, json={"kind": "other", "notes": "йога 40 минут"})
    assert alone.status_code == 201
    (ws,) = await _sessions(session_factory)
    assert (ws.user_id, ws.kind, ws.joint_id, ws.created_by) == (ANNA, "other", None, ANNA)

    others = await api.post("/api/sessions/note", headers=AS_ANNA,
                            json={"participants": [ADMIN_ID], "kind": "boxing", "notes": "бокс"})
    assert others.status_code == 403


@pytest.mark.parametrize("body", [
    {"kind": "strength", "notes": "присед"},  # strength workouts are logged set by set
    {"kind": "boxing", "notes": "   "},
    {"kind": "boxing"},
])
async def test_note_needs_a_note_kind_and_text(api, people, body):
    assert (await api.post("/api/sessions/note", headers=AS_ANNA, json=body)).status_code == 422


async def test_live_workouts_are_strength(api, people, session_factory):
    await api.post("/api/live", json={}, headers=AS_ANNA)
    (ws,) = await _sessions(session_factory)
    assert ws.kind == "strength"


async def test_a_note_workout_takes_no_sets(api, people):
    (boxing,) = (await api.post("/api/sessions/note", headers=AS_ANNA,
                                json={"kind": "boxing", "notes": "бокс"})).json()

    response = await api.post(f"/api/live/sessions/{boxing['id']}/sets", headers=AS_ANNA, json={
        "client_uid": "b-1", "exercise": "Присед", "set_no": 1, "weight_kg": 50, "reps": 10,
    })

    assert response.status_code == 409


async def test_finish_keeps_note_workouts_without_sets(api, people, session_factory):
    # A joint group still open: an empty strength session (dropped) and a boxing one (kept).
    started = datetime.utcnow() - timedelta(hours=1)
    strength = await add_session(session_factory, ADMIN_ID, [], started_at=started, finished=False,
                                 joint_id="j-1", created_by=ADMIN_ID)
    boxing = await add_session(session_factory, ANNA, [], started_at=started, finished=False,
                               joint_id="j-1", created_by=ADMIN_ID, kind="boxing", notes="бокс")

    finished = (await api.post("/api/live/finish", headers=TRAINER)).json()

    assert finished == {"finished": [boxing], "deleted": [strength]}
    assert [(ws.id, ws.kind) for ws in await _sessions(session_factory)] == [(boxing, "boxing")]


async def test_boxing_counts_as_a_workout_but_not_towards_volume_or_records(session_factory):
    just_now = datetime.utcnow()  # inside the current week and day whenever the test runs
    squat = [{"exercise": "Присед", "weight_kg": 60, "reps": 10}]
    await add_session(session_factory, ANNA, squat, started_at=just_now)
    # Even a note workout that somehow has sets must not move the numbers.
    await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 200, "reps": 10}],
                      started_at=just_now, kind="boxing", notes="бокс")

    async with session_factory() as s:
        prs = await queries.get_exercise_prs(s, ANNA)
        _, progress = await queries.get_exercise_progress(s, ANNA, "Присед")
        period = await queries.get_period_stats(s, ANNA, just_now.date(), just_now.date())
        week = await queries.get_week_stats(s, ANNA)
        glob = await queries.get_global_stats(s)

    assert [(r["name"], r["max_weight"]) for r in prs] == [("Присед", 60.0)]
    assert [w for _, w in progress] == [60.0]
    assert (period["sessions_count"], period["total_volume"]) == (2, 600.0)
    assert period["top_exercises"] == [{"name": "Присед", "max_weight": 60.0}]
    assert (week["total_sessions_week"], week["total_volume_week"]) == (2, 600)
    assert glob["total_volume_kg"] == 600.0


async def test_history_shows_the_note(api, people, harness, session_factory):
    await api.post("/api/sessions/note", headers=AS_ANNA, json={"kind": "boxing", "notes": EVIL})
    await api.post("/api/sessions/note", headers=AS_ANNA, json={"kind": "other", "notes": "йога"})

    (history,) = texts(await harness.send(harness.user(ANNA, "Анна"), "/history"))

    assert_telegram_html(history)
    assert f"— Бокс — {escape(EVIL)}" in history
    assert "— Другое — йога" in history
    listed = (await api.get("/api/sessions", headers=AS_ANNA)).json()["sessions"]
    assert sorted(s["kind"] for s in listed) == ["boxing", "other"]
