"""«Табло», part (г): records with the reps of the best set, the trainer's clients at a glance
(weight, its weekly change, the last workout, the goal) — bot/db/overview.py, /api/admin/clients."""
from datetime import date, datetime, timedelta

from bot.db.overview import weight_summary
from bot.timefmt import moscow_today
from conftest import ADMIN_ID, add_session, tma_auth

TRAINER = tma_auth(ADMIN_ID, "Тренер")
ILYA, MAX, TIMUR = 21, 22, 23  # made-up clients
TODAY = date(2026, 10, 4)


def test_weight_mean_of_seven_days_and_its_change_in_a_week():
    entries = [
        (date(2026, 9, 20), 83.0),  # outside both weeks
        (date(2026, 9, 21), 82.4), (date(2026, 9, 25), 82.2), (date(2026, 9, 27), 82.0),  # 21–27.09: 82.2
        (date(2026, 9, 28), 81.9), (date(2026, 10, 2), 82.3),
        (date(2026, 10, 4), 81.6), (date(2026, 10, 4), 81.5),  # the last of the day counts
    ]
    w = weight_summary(entries, TODAY)
    assert (w.kg, w.day, w.avg7, w.week_change) == (81.5, TODAY, 81.9, -0.3)


def test_weight_without_entries_in_a_week_has_no_mean_or_change():
    assert weight_summary([], TODAY) is None
    old = weight_summary([(date(2026, 9, 1), 70.0)], TODAY)
    assert (old.kg, old.avg7, old.week_change) == (70.0, None, None)
    one_week = weight_summary([(date(2026, 10, 1), 70.0)], TODAY)
    assert (one_week.avg7, one_week.week_change) == (70.0, None)


async def _people(api) -> None:
    for uid, name in ((ADMIN_ID, "Тренер"), (ILYA, "Илья"), (MAX, "Макс"), (TIMUR, "Тимур")):
        assert (await api.get("/api/auth/me", headers=tma_auth(uid, name))).status_code == 200


async def test_records_come_with_the_reps_of_the_heaviest_set_and_the_last_day(api, session_factory):
    await _people(api)
    ilya = tma_auth(ILYA, "Илья")
    await add_session(session_factory, ILYA, [
        {"exercise": "Присед", "weight_kg": 140, "reps": 3, "warmup": True},  # a warm-up is no record
        {"exercise": "Присед", "weight_kg": 110, "reps": 5},
        {"exercise": "Присед", "weight_kg": 110, "reps": 6},
        {"exercise": "Выпады", "weight_kg": 12, "reps": 10, "per_side": True},
    ], started_at=datetime(2026, 9, 20, 15))
    await add_session(session_factory, ILYA, [{"exercise": "Присед", "weight_kg": 100, "reps": 8}],
                      started_at=datetime(2026, 9, 30, 21, 30))  # 01.10 in Moscow

    prs = (await api.get("/api/stats/prs", headers=ilya)).json()

    assert prs == [
        {"name": "Присед", "max_weight": 110.0, "reps": 6, "last_done": "2026-10-01"},
        {"name": "Выпады", "max_weight": 24.0, "reps": 10, "last_done": "2026-09-20"},
    ]
    assert (await api.get(f"/api/admin/clients/{ILYA}/stats/prs", headers=TRAINER)).json() == prs


async def test_the_trainer_sees_clients_with_weight_last_workout_and_goal(api, session_factory):
    from bot.db.models import BodyWeightEntry

    await _people(api)
    today = moscow_today()
    noon = lambda d: datetime(d.year, d.month, d.day, 9)  # noqa: E731  12:00 in Moscow
    async with session_factory() as s:
        s.add_all([
            BodyWeightEntry(user_id=ILYA, weight_kg=82.3, logged_at=noon(today - timedelta(days=8))),
            BodyWeightEntry(user_id=ILYA, weight_kg=82.0, logged_at=noon(today)),
            BodyWeightEntry(user_id=MAX, weight_kg=63.5, logged_at=noon(today - timedelta(days=1))),
        ])
        await s.commit()
    await add_session(session_factory, ILYA, [{"exercise": "Присед", "weight_kg": 100, "reps": 5}],
                      started_at=noon(today - timedelta(days=3)))
    await add_session(session_factory, MAX, [], started_at=noon(today - timedelta(days=1)), kind="boxing", notes="лапы")
    await add_session(session_factory, ADMIN_ID, [{"exercise": "Присед", "weight_kg": 120, "reps": 5}], started_at=noon(today))
    await api.put(f"/api/admin/clients/{ILYA}/goal", json={"goal": 2}, headers=TRAINER)

    clients = (await api.get("/api/admin/clients", headers=TRAINER)).json()

    assert [c["first_name"] for c in clients] == ["Макс", "Илья", "Тимур"]  # the trainer is not a client
    maks, ilya, timur = clients
    assert (ilya["weight_kg"], ilya["weight_date"], ilya["weight_avg7"], ilya["weight_week"]) == (
        82.0, today.isoformat(), 82.0, -0.3)
    assert ilya["last_workout"] == {"date": (today - timedelta(days=3)).isoformat(), "kind": "strength",
                                    "notes": None, "exercises": ["Присед"]}
    assert (ilya["goal"]["goal"], ilya["goal"]["done"]) == (2, 1 if today.weekday() >= 3 else 0)
    assert maks["last_workout"]["kind"] == "boxing" and maks["weight_week"] is None
    assert timur["weight_kg"] is None and timur["last_workout"] is None and timur["goal"]["goal"] == 3

    one = (await api.get(f"/api/admin/clients/{ILYA}/overview", headers=TRAINER)).json()
    assert one == ilya
    assert (await api.get("/api/admin/clients/999/overview", headers=TRAINER)).status_code == 404
    assert (await api.get("/api/admin/clients", headers=tma_auth(ILYA, "Илья"))).status_code == 403


def test_weight_rounds_half_up_like_the_app():
    w = weight_summary([(date(2026, 10, 3), 82.2), (date(2026, 10, 4), 82.3)], TODAY)
    assert w.avg7 == 82.3  # 82.25
