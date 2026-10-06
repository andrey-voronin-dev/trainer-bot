"""«Табло»: what the trainer's lists of people show — the date a person last trained
(«был 30.09» in «С кем тренируешься»)."""
from datetime import datetime

from conftest import ADMIN_ID, add_session, tma_auth

TRAINER = tma_auth(ADMIN_ID, "Тренер")
ILYA, MAX, TIMUR = 21, 22, 23  # made-up clients


async def _people(api) -> None:
    for uid, name in ((ADMIN_ID, "Тренер"), (ILYA, "Илья"), (MAX, "Макс"), (TIMUR, "Тимур")):
        assert (await api.get("/api/auth/me", headers=tma_auth(uid, name))).status_code == 200


async def test_users_come_with_the_date_of_their_last_finished_workout(api, session_factory):
    await _people(api)
    squat = [{"exercise": "Присед", "weight_kg": 60, "reps": 5}]
    await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 9, 24, 15))
    await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 9, 29, 21, 30))  # 30.09 in Moscow
    await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 10, 4, 15), finished=False)  # in progress
    await add_session(session_factory, MAX, [], started_at=datetime(2026, 10, 1, 15), kind="boxing", notes="лапы")

    users = (await api.get("/api/admin/users", headers=TRAINER)).json()

    assert {u["first_name"]: u["last_done"] for u in users} == {
        "Илья": "2026-09-30", "Макс": "2026-10-01", "Тимур": None, "Тренер": None,
    }


async def test_only_the_trainer_lists_people(api):
    await _people(api)
    assert (await api.get("/api/admin/users", headers=tma_auth(ILYA, "Илья"))).status_code == 403


async def test_last_top_set_of_every_exercise(api, session_factory):
    await _people(api)
    await add_session(session_factory, ILYA, [
        {"exercise": "Румынская тяга", "weight_kg": 100, "reps": 8},
        {"exercise": "Тяга гантели", "weight_kg": 30, "reps": 10},
    ], started_at=datetime(2026, 9, 20, 15))
    await add_session(session_factory, ILYA, [
        {"exercise": "Румынская тяга", "weight_kg": 60, "reps": 10, "warmup": True},
        {"exercise": "Румынская тяга", "weight_kg": 110, "reps": 6},
        {"exercise": "Румынская тяга", "weight_kg": 105, "reps": 6},
        {"exercise": "Выпады", "weight_kg": 12, "reps": 10, "per_side": True},  # 24 kg in all
    ], started_at=datetime(2026, 9, 28, 15))
    await add_session(session_factory, ILYA, [{"exercise": "Румынская тяга", "weight_kg": 200, "reps": 1}],
                      started_at=datetime(2026, 10, 2, 15), finished=False)  # in progress: not «прошлый раз»

    tops = (await api.get(f"/api/live/last-all?user_id={ILYA}", headers=TRAINER)).json()

    assert tops == [
        {"exercise": "Выпады", "date": "2026-09-28", "weight_kg": 24.0, "reps": 10},
        {"exercise": "Румынская тяга", "date": "2026-09-28", "weight_kg": 110.0, "reps": 6},
        {"exercise": "Тяга гантели", "date": "2026-09-20", "weight_kg": 30.0, "reps": 10},
    ]
    assert (await api.get("/api/live/last-all", headers=tma_auth(ILYA, "Илья"))).json() == tops
    assert (await api.get(f"/api/live/last-all?user_id={ILYA}", headers=tma_auth(MAX, "Макс"))).status_code == 403
