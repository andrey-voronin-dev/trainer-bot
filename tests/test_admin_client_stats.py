"""Item: the trainer sees a client's exercise progress and period comparison
(the Mini App's client portfolio now calls these endpoints)."""
from datetime import datetime, timedelta
from urllib.parse import quote

from conftest import ADMIN_ID, save_workout, tma_auth

CLIENT_ID = 42


async def _client_with_history(api, session_factory) -> None:
    assert (await api.get("/api/auth/me", headers=tma_auth(CLIENT_ID, "Иван"))).status_code == 200
    today = datetime.utcnow().replace(hour=10, minute=0, second=0, microsecond=0)
    # This week and the week before: "Жим лёжа" 80 -> 90, plus "Жим" to check exact matching.
    await save_workout(session_factory, CLIENT_ID, [("Жим лёжа", 80.0), ("Жим", 20.0)], started_at=today - timedelta(days=9))
    await save_workout(session_factory, CLIENT_ID, [("Жим лёжа", 90.0)], started_at=today - timedelta(days=1))


async def test_trainer_gets_client_exercise_progress(api, session_factory):
    await _client_with_history(api, session_factory)

    response = await api.get(
        f"/api/admin/clients/{CLIENT_ID}/stats/exercise/{quote('Жим')}", headers=tma_auth(ADMIN_ID, "Тренер")
    )

    assert response.status_code == 200
    body = response.json()
    assert body["exercise_name"] == "Жим"
    assert [p["max_weight"] for p in body["data"]] == [20.0]
    # the most reps of a working set: the progress of an exercise done with the body's own weight
    assert all(isinstance(p["max_reps"], int) and p["max_reps"] > 0 for p in body["data"])


async def test_trainer_compares_client_periods(api, session_factory):
    await _client_with_history(api, session_factory)
    today = datetime.utcnow().date()
    params = {
        "p1_start": (today - timedelta(days=6)).isoformat(), "p1_end": today.isoformat(),
        "p2_start": (today - timedelta(days=13)).isoformat(), "p2_end": (today - timedelta(days=7)).isoformat(),
    }

    response = await api.get(
        f"/api/admin/clients/{CLIENT_ID}/stats/compare", params=params, headers=tma_auth(ADMIN_ID, "Тренер")
    )

    assert response.status_code == 200
    p1, p2 = response.json()["period1"], response.json()["period2"]
    assert (p1["sessions_count"], p2["sessions_count"]) == (1, 1)
    assert p1["top_exercises"][0] == {"name": "Жим лёжа", "max_weight": 90.0}
    assert {e["name"]: e["max_weight"] for e in p2["top_exercises"]} == {"Жим лёжа": 80.0, "Жим": 20.0}


async def test_client_stats_are_trainer_only(api, session_factory):
    await _client_with_history(api, session_factory)
    stranger = tma_auth(7, "Чужой")

    progress = await api.get(f"/api/admin/clients/{CLIENT_ID}/stats/exercise/{quote('Жим')}", headers=stranger)
    compare = await api.get(
        f"/api/admin/clients/{CLIENT_ID}/stats/compare",
        params={"p1_start": "2026-01-01", "p1_end": "2026-01-07", "p2_start": "2025-12-25", "p2_end": "2025-12-31"},
        headers=stranger,
    )

    assert (progress.status_code, compare.status_code) == (403, 403)
