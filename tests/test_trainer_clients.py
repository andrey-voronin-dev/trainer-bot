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
