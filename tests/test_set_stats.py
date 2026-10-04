"""Spec 1, "Статистика — на подходы": volume = Σ weight × reps over non-warm-up sets,
a per-side weight counts twice, records = max of that weight; unfinished sessions
(a workout in progress) are not counted."""
from datetime import datetime, timedelta

from bot.db import queries
from bot.db.models import WorkoutSet
from bot.setfmt import format_sets
from conftest import ADMIN_ID, add_session, texts, tma_auth

DAY = datetime.utcnow().replace(hour=9, minute=0, second=0, microsecond=0) - timedelta(days=1)
ANNA = 11

WORKOUT = [
    {"exercise": "Присед", "weight_kg": 100, "reps": 3, "warmup": True},  # heaviest, but a warm-up
    {"exercise": "Присед", "weight_kg": 60, "reps": 10},
    {"exercise": "Присед", "weight_kg": 60, "reps": 10},
    {"exercise": "Жим в Смите", "weight_kg": 25, "reps": 8, "per_side": True},  # 50 kg in total
]
# volume: 60×10 + 60×10 + (25×2)×8 = 1600; records: Присед 60, Жим в Смите 50


async def _anna_with_workouts(session_factory):
    await add_session(session_factory, ANNA, WORKOUT, started_at=DAY)
    # in progress: must not count anywhere
    await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 200, "reps": 10}],
                      started_at=DAY + timedelta(hours=20), finished=False)


async def test_records_and_progress_skip_warmups_and_double_per_side(session_factory):
    await _anna_with_workouts(session_factory)

    async with session_factory() as s:
        prs = await queries.get_exercise_prs(s, ANNA)
        name, progress = await queries.get_exercise_progress(s, ANNA, "Жим в Смите")
    assert prs == [{"name": "Присед", "max_weight": 60.0}, {"name": "Жим в Смите", "max_weight": 50.0}]
    assert (name, [w for _, w in progress]) == ("Жим в Смите", [50.0])


async def test_period_and_global_volume(session_factory):
    await _anna_with_workouts(session_factory)
    day = DAY.date()

    async with session_factory() as s:
        period = await queries.get_period_stats(s, ANNA, day, day)
        glob = await queries.get_global_stats(s)
        count = await queries.get_session_count(s, ANNA)

    assert (period["sessions_count"], period["total_volume"]) == (1, 1600.0)
    assert period["top_exercises"][0] == {"name": "Присед", "max_weight": 60.0}
    assert (glob["sessions_finished"], glob["sets"], glob["total_volume_kg"]) == (1, 4, 1600.0)
    assert count == 1


async def test_week_volume(session_factory):
    just_now = datetime.utcnow() - timedelta(minutes=1)  # always in the current week
    await add_session(session_factory, ANNA, WORKOUT, started_at=just_now)
    await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 200, "reps": 10}],
                      started_at=just_now, finished=False)

    async with session_factory() as s:
        week = await queries.get_week_stats(s, ANNA)

    assert (week["total_sessions_week"], week["total_volume_week"]) == (1, 1600)


async def test_admin_stats_counts_sets(harness, session_factory):
    await _anna_with_workouts(session_factory)
    admin = harness.user(user_id=ADMIN_ID, first_name="Тренер")

    (reply,) = texts(await harness.send(admin, "/admin_stats"))

    assert "Подходов записано: <b>4</b>" in reply
    assert "Общий тоннаж: <b>1600 кг</b>" in reply


async def test_history_lists_finished_workouts_by_sets(api, harness, session_factory):
    await _anna_with_workouts(session_factory)

    sessions = (await api.get("/api/sessions", headers=tma_auth(ANNA, "Анна"))).json()["sessions"]
    (history,) = texts(await harness.send(harness.user(ANNA, "Анна"), "/history"))

    assert len(sessions) == 1  # the workout in progress is not in the history
    assert [s["warmup"] for s in sessions[0]["sets"]] == [True, False, False, False]
    assert "• Присед: р 100×3, 60×10 ×2\n    • Жим в Смите: 25/ст×8" in history


def test_set_text_form():
    def sets(*values):
        return [WorkoutSet(exercise="x", set_no=i, weight_kg=w, reps=r, per_side=p, side=side, warmup=wu)
                for i, (w, r, p, side, wu) in enumerate(values, start=1)]

    plain = (12, 10, False, None, False)
    assert format_sets(sets(*[plain] * 5)) == "12×10 ×5"
    assert format_sets(sets((50, 10, False, None, False), (55, 8, False, None, False))) == "50×10, 55×8"
    assert format_sets(sets((12.5, 10, True, "R", False), (12.5, 10, True, "L", False))) == "12.5/ст×10 П, 12.5/ст×10 Л"
    assert format_sets(sets((20, 10, False, None, True), (0, 15, False, None, False))) == "р 20×10, 0×15"


async def test_old_mini_app_edits_write_sets(api, session_factory):
    """The current Mini App still edits "sets × reps × weight" entries; they map onto sets."""
    headers = tma_auth(ANNA, "Анна")
    created = (await api.post("/api/sessions", json={"exercises": [
        {"name": "Присед", "sets": 3, "reps": 10, "weight_kg": 60},
        {"name": "Выпады", "sets": 2, "reps": 12, "weight_kg": 20},
    ]}, headers=headers)).json()
    sid = created["id"]
    squat_id = created["exercises"][0]["id"]

    edited = await api.put(f"/api/sessions/{sid}/exercises/{squat_id}",
                           json={"name": "Присед", "sets": 4, "reps": 8, "weight_kg": 70}, headers=headers)
    assert edited.json()["id"] == squat_id  # the entry keeps its id across edits
    added = await api.post(f"/api/sessions/{sid}/exercises",
                           json={"name": "Жим лёжа", "sets": 1, "reps": 5, "weight_kg": 80}, headers=headers)
    lunges_id = created["exercises"][1]["id"]
    assert (await api.delete(f"/api/sessions/{sid}/exercises/{lunges_id}", headers=headers)).status_code == 200

    async with session_factory() as s:
        ws = await queries.load_session(s, sid)
        rows = [(x.exercise, x.set_no, x.reps, x.weight_kg) for x in queries.ordered_sets(ws)]
        listed = [se.exercise for se in ws.exercise_list]
        legacy = len(ws.legacy_entries)
    assert rows == [("Присед", n, 8, 70.0) for n in range(1, 5)] + [("Жим лёжа", 1, 5, 80.0)]
    assert listed == ["Присед", "Жим лёжа"]
    assert legacy == 0
    assert added.json()["name"] == "Жим лёжа"
