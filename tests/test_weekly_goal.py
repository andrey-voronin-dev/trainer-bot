"""«Табло», home: the weekly goal and the streak (bot/db/goal.py, /api/goal).

A week is Monday to Sunday in Moscow and counts training days with a finished strength or
boxing workout; the streak is the weeks in a row that reached the goal."""
from datetime import date, datetime, timedelta

from bot.db.goal import goal_status
from bot.timefmt import moscow_today
from conftest import ADMIN_ID, add_session, tma_auth

TRAINER = tma_auth(ADMIN_ID, "Тренер")
ILYA, MAX = 21, 22  # made-up clients
ILYA_AUTH = tma_auth(ILYA, "Илья")

WED = date(2026, 10, 7)  # a Wednesday
MON = date(2026, 10, 5)


def weeks_ago(n: int, weekday: int = 0) -> date:
    return MON - timedelta(weeks=n) + timedelta(days=weekday)


def test_streak_counts_weeks_in_a_row_and_waits_for_the_current_one():
    days = {
        weeks_ago(1), weeks_ago(1, 2),  # last week: 2 days — reached
        weeks_ago(2), weeks_ago(2, 6),  # reached
        weeks_ago(3),  # 1 day — not reached: the streak stops here
        weeks_ago(4), weeks_ago(4, 1), weeks_ago(5), weeks_ago(5, 4), weeks_ago(6), weeks_ago(6, 5),  # 3 in a row
        MON,  # this week: 1 so far
    }
    status = goal_status(days, goal=2, today=WED)
    assert (status.goal, status.done, status.streak, status.best, status.week_start) == (2, 1, 2, 3, MON)

    # once this week reaches the goal it joins the streak
    reached = goal_status(days | {WED}, goal=2, today=WED)
    assert (reached.done, reached.streak, reached.best) == (2, 3, 3)


def test_a_missed_week_before_the_current_one_breaks_the_streak():
    status = goal_status({weeks_ago(2), weeks_ago(2, 1), MON, MON + timedelta(days=1)}, goal=2, today=WED)
    assert (status.done, status.streak, status.best) == (2, 1, 1)
    empty = goal_status(set(), goal=3, today=WED)
    assert (empty.done, empty.streak, empty.best) == (0, 0, 0)


def test_days_after_today_do_not_count():
    status = goal_status({MON, WED + timedelta(days=1)}, goal=1, today=WED)
    assert (status.done, status.streak) == (1, 1)


def _utc(day: date, hour: int = 15) -> datetime:
    return datetime(day.year, day.month, day.day, hour)


async def _people(api) -> None:
    for uid, name in ((ADMIN_ID, "Тренер"), (ILYA, "Илья"), (MAX, "Макс")):
        assert (await api.get("/api/auth/me", headers=tma_auth(uid, name))).status_code == 200


async def test_goal_and_streak_of_the_person(api, session_factory):
    await _people(api)
    monday = moscow_today() - timedelta(days=moscow_today().weekday())
    week = lambda n, d=0: monday - timedelta(weeks=n) + timedelta(days=d)  # noqa: E731
    squat = [{"exercise": "Присед", "weight_kg": 60, "reps": 5}]
    await add_session(session_factory, ILYA, squat, started_at=_utc(week(1)))
    await add_session(session_factory, ILYA, [], started_at=_utc(week(1, 2)), kind="boxing", notes="лапы")
    await add_session(session_factory, ILYA, [], started_at=_utc(week(1, 3)), kind="other", notes="бег")  # not counted
    await add_session(session_factory, ILYA, squat, started_at=_utc(week(2)))
    await add_session(session_factory, ILYA, squat, started_at=_utc(week(3)))
    await add_session(session_factory, ILYA, squat, started_at=_utc(week(3, 4)))
    # this week: Monday in Moscow — Sunday 21:30 UTC; a second workout that day is the same day
    await add_session(session_factory, ILYA, squat, started_at=_utc(week(1, 6), 21) + timedelta(minutes=30))
    await add_session(session_factory, ILYA, [], started_at=_utc(monday), kind="boxing", notes="мешок")
    await add_session(session_factory, ILYA, squat, started_at=_utc(monday), finished=False)  # in progress
    await add_session(session_factory, MAX, squat, started_at=_utc(week(1)))  # someone else's

    got = (await api.get("/api/goal", headers=ILYA_AUTH)).json()
    assert got == {"goal": 3, "done": 1, "streak": 0, "best": 0, "week_start": monday.isoformat()}

    changed = await api.put("/api/goal", json={"goal": 2}, headers=ILYA_AUTH)
    assert changed.json() == {"goal": 2, "done": 1, "streak": 1, "best": 1, "week_start": monday.isoformat()}
    assert (await api.get("/api/goal", headers=ILYA_AUTH)).json()["goal"] == 2

    # the trainer changes it too, from «Тренер»; the current week reaches 1 and joins the streak
    by_trainer = await api.put(f"/api/admin/clients/{ILYA}/goal", json={"goal": 1}, headers=TRAINER)
    assert by_trainer.json() == {"goal": 1, "done": 1, "streak": 4, "best": 4, "week_start": monday.isoformat()}
    assert (await api.get(f"/api/admin/clients/{ILYA}/goal", headers=TRAINER)).json()["goal"] == 1
    assert (await api.get("/api/goal", headers=ILYA_AUTH)).json()["goal"] == 1
    assert (await api.get("/api/goal", headers=tma_auth(MAX, "Макс"))).json()["goal"] == 3


async def test_goal_is_one_to_seven_and_only_the_trainer_changes_someone_elses(api):
    await _people(api)
    for bad in (0, 8):
        assert (await api.put("/api/goal", json={"goal": bad}, headers=ILYA_AUTH)).status_code == 422
    assert (await api.put(f"/api/admin/clients/{MAX}/goal", json={"goal": 4}, headers=ILYA_AUTH)).status_code == 403
    assert (await api.get(f"/api/admin/clients/{MAX}/goal", headers=ILYA_AUTH)).status_code == 403
    assert (await api.put("/api/admin/clients/999/goal", json={"goal": 4}, headers=TRAINER)).status_code == 404
    assert (await api.get("/api/goal", headers=tma_auth(MAX, "Макс"))).json()["goal"] == 3


async def test_clients_see_the_name_of_their_trainer(api):
    me = (await api.get("/api/auth/me", headers=ILYA_AUTH)).json()
    assert me["trainer_name"] is None  # the trainer has not opened the bot yet
    await api.get("/api/auth/me", headers=TRAINER)
    assert (await api.get("/api/auth/me", headers=ILYA_AUTH)).json()["trainer_name"] == "Тренер"


async def test_workouts_of_a_range_of_moscow_days(api, session_factory):
    await _people(api)
    squat = [{"exercise": "Присед", "weight_kg": 60, "reps": 5}]
    late = await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 9, 30, 21, 30))  # 01.10 Moscow
    first = await add_session(session_factory, ILYA, [], started_at=datetime(2026, 10, 1, 6), kind="boxing", notes="лапы")
    await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 9, 30, 20, 59))  # 30.09 23:59 Moscow
    await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 10, 31, 21))  # 01.11 Moscow
    await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 10, 10, 15), finished=False)
    await add_session(session_factory, MAX, squat, started_at=datetime(2026, 10, 10, 15))
    last = await add_session(session_factory, ILYA, squat, started_at=datetime(2026, 10, 31, 20))  # 31.10 23:00

    got = (await api.get("/api/sessions/range?start=2026-10-01&end=2026-10-31", headers=ILYA_AUTH)).json()

    assert [s["id"] for s in got] == [late, first, last]
    assert got[0]["sets"][0]["exercise"] == "Присед" and got[1]["kind"] == "boxing"
    bad = ("start=2026-10-31&end=2026-10-01", "start=2026-08-01&end=2026-11-01", "start=x&end=2026-10-01")
    for query in bad:
        assert (await api.get(f"/api/sessions/range?{query}", headers=ILYA_AUTH)).status_code == 422


async def test_my_bookings_with_the_past_ones_for_the_calendar(api, session_factory):
    from bot.db.models import Booking

    await _people(api)
    now = datetime.utcnow().replace(minute=0, second=0, microsecond=0)
    async with session_factory() as s:
        s.add_all([
            Booking(user_id=ILYA, slot_time=now - timedelta(days=3)),
            Booking(user_id=ILYA, slot_time=now - timedelta(days=2), status="cancelled"),
            Booking(user_id=ILYA, slot_time=now + timedelta(days=1)),
            Booking(user_id=MAX, slot_time=now - timedelta(days=1)),
        ])
        await s.commit()

    upcoming = (await api.get("/api/bookings/my", headers=ILYA_AUTH)).json()
    every = (await api.get("/api/bookings/my?include_past=true", headers=ILYA_AUTH)).json()

    assert [b["slot_time"][:10] for b in upcoming] == [(now + timedelta(days=1)).date().isoformat()]
    assert [b["slot_time"][:10] for b in every] == [
        (now - timedelta(days=3)).date().isoformat(), (now + timedelta(days=1)).date().isoformat(),
    ]
