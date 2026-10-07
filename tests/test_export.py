"""Spec 4, export contract (trena-export v3): the only link to the external base,
whose importer checks keys and types. Values are raw. v2 = v1 + sessions[].kind,
v3 = v2 + sets[].effort and sets[].note (marks per set)."""
import io
import json
import zipfile
from datetime import datetime

from aiogram.methods import SendDocument

from bot.db.models import CustomExercise
from bot.export import build_export_data
from conftest import ADMIN_ID, add_session, texts, tma_auth

NOW = datetime(2026, 10, 4, 18, 0)  # Moscow 21:00, 4 Oct -> period 20 Sep … 4 Oct
ANNA = 11

TOP_KEYS = {"format", "version", "generated_at", "from", "to", "people", "sessions", "sets",
            "exercise_notes", "bodyweight", "food", "food_days"}
SESSION_KEYS = {"id", "tg_id", "date", "started_at", "finished_at", "joint_id", "created_by", "note", "kind"}
SET_KEYS = {"id", "session_id", "exercise", "custom", "order", "set_no", "weight", "per_side", "reps",
            "side", "warmup", "rpe", "effort", "note", "created_at", "updated_at"}


async def _people(api):
    for headers in (tma_auth(ADMIN_ID, "Тренер", "coach"), tma_auth(ANNA, "Анна")):
        await api.get("/api/auth/me", headers=headers)


async def _log_weight(session_factory, user_id: int, weight: float, at: datetime) -> None:
    from bot.db import queries

    async with session_factory() as s:
        entry = await queries.log_bodyweight(s, user_id, weight)
        entry.logged_at = at
        await s.commit()


async def test_export_follows_the_contract(api, session_factory):
    await _people(api)
    async with session_factory() as s:
        s.add(CustomExercise(name="Тяга санок", muscle="ноги", created_by=ADMIN_ID))
        await s.commit()
    # 21:30 UTC on 3 Oct is already 4 Oct in Moscow
    late = await add_session(session_factory, ANNA, [
        {"exercise": "Присед", "weight_kg": 20, "reps": 10, "warmup": True},
        {"exercise": "Присед", "weight_kg": 55, "reps": 6, "per_side": True},
        {"exercise": "Тяга санок", "weight_kg": 40, "reps": 20, "side": "L", "rpe": 8,
         "effort": "fail_first", "note": "хват сорвался"},
    ], started_at=datetime(2026, 10, 3, 21, 30), marks={"Присед": {"effort": "assisted"}},
        joint_id="j-1", created_by=ADMIN_ID, notes="ноги", plan_id=5)  # plan_id is not exported
    running = await add_session(session_factory, ANNA, [{"exercise": "Жим лёжа", "weight_kg": 40, "reps": 8}],
                                started_at=datetime(2026, 10, 4, 17, 0), finished=False)
    boxing = await add_session(session_factory, ANNA, [], started_at=datetime(2026, 10, 2, 15, 0),
                               kind="boxing", notes="3 раунда на мешке")
    await _log_weight(session_factory, ANNA, 77.4, datetime(2026, 10, 3, 22, 0))

    async with session_factory() as s:
        data = await build_export_data(s, 14, now=NOW)

    assert set(data) == TOP_KEYS
    assert (data["format"], data["version"], data["generated_at"]) == ("trena-export", 3, "2026-10-04T18:00:00Z")
    assert (data["from"], data["to"]) == ("2026-09-20", "2026-10-04")
    assert (data["food"], data["food_days"]) == ([], [])
    assert data["people"] == [
        {"tg_id": ANNA, "name": "Анна", "username": None},
        {"tg_id": ADMIN_ID, "name": "Тренер", "username": "coach"},  # appears as created_by
    ]

    sessions = {s["id"]: s for s in data["sessions"]}
    assert all(set(s) == SESSION_KEYS for s in data["sessions"])
    assert sessions[late] == {
        "id": late, "tg_id": ANNA, "date": "2026-10-04", "started_at": "2026-10-03T21:30:00Z",
        "finished_at": "2026-10-03T22:30:00Z", "joint_id": "j-1", "created_by": ADMIN_ID, "note": "ноги",
        "kind": "strength",
    }
    assert (sessions[boxing]["kind"], sessions[boxing]["note"]) == ("boxing", "3 раунда на мешке")
    assert not [s for s in data["sets"] if s["session_id"] == boxing]
    assert sessions[running]["finished_at"] is None  # unfinished workouts are exported too
    assert sessions[running]["joint_id"] is None  # empty values are null, not missing

    assert all(set(s) == SET_KEYS for s in data["sets"])
    squat = [s for s in data["sets"] if s["exercise"] == "Присед"]
    assert [(s["weight"], s["per_side"], s["warmup"], s["set_no"], s["order"]) for s in squat] == [
        (20.0, False, True, 1, 1),
        (55.0, True, False, 2, 1),  # per-side weight is NOT doubled
    ]
    sled = next(s for s in data["sets"] if s["exercise"] == "Тяга санок")
    assert (sled["custom"], sled["side"], sled["rpe"], sled["order"]) == (True, "L", 8.0, 2)
    assert (sled["effort"], sled["note"]) == ("fail_first", "хват сорвался")
    assert (squat[0]["effort"], squat[0]["note"]) == (None, None)
    assert squat[0]["custom"] is False
    assert squat[0]["created_at"] == "2026-10-03T21:30:00Z"

    assert data["exercise_notes"] == [{"session_id": late, "exercise": "Присед", "effort": "assisted", "note": None}]
    assert data["bodyweight"] == [{"id": 1, "tg_id": ANNA, "date": "2026-10-04",
                                   "logged_at": "2026-10-03T22:00:00Z", "weight": 77.4}]
    json.dumps(data)  # serializable as is


async def test_period_is_by_moscow_date(api, session_factory):
    await _people(api)
    before = await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 50, "reps": 5}],
                               started_at=datetime(2026, 9, 19, 20, 59))  # 19 Sep 23:59 in Moscow
    first = await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 50, "reps": 5}],
                              started_at=datetime(2026, 9, 19, 21, 0))  # 20 Sep 00:00 in Moscow

    async with session_factory() as s:
        data = await build_export_data(s, 14, now=NOW)

    assert [s["id"] for s in data["sessions"]] == [first]
    assert before not in {s["session_id"] for s in data["sets"]}


async def test_trainer_gets_the_file_in_telegram_via_api(api, session_factory):
    await _people(api)
    await add_session(session_factory, ANNA, [{"exercise": "Присед", "weight_kg": 50, "reps": 5}],
                      started_at=datetime.utcnow())

    response = await api.post("/api/admin/export", json={"days": 30}, headers=tma_auth(ADMIN_ID, "Тренер"))

    assert response.status_code == 200
    (sent,) = api.fake_bot.documents
    assert sent["chat_id"] == ADMIN_ID
    assert sent["filename"] == response.json()["filename"]
    assert sent["filename"].startswith("trena-export-") and sent["filename"].endswith(".zip")
    with zipfile.ZipFile(io.BytesIO(sent["data"])) as archive:
        assert archive.namelist() == ["export.json"]
        data = json.loads(archive.read("export.json"))
    assert data["format"] == "trena-export" and len(data["sets"]) == 1
    assert sent["filename"] == f"trena-export-{data['to']}.zip"


async def test_export_is_trainer_only(api, harness):
    response = await api.post("/api/admin/export", json={"days": 14}, headers=tma_auth(ANNA, "Анна"))
    assert response.status_code == 403
    assert api.fake_bot.documents == []

    assert await harness.send(harness.user(ANNA, "Анна"), "/export") == []  # silence, like /admin_stats


async def test_export_command_in_chat(harness, session_factory):
    trainer = harness.user(ADMIN_ID, "Тренер")
    await harness.send(trainer, "/start")

    (default,) = [r for r in await harness.send(trainer, "/export") if isinstance(r, SendDocument)]
    (sixty,) = [r for r in await harness.send(trainer, "/export 60") if isinstance(r, SendDocument)]
    (usage,) = texts(await harness.send(trainer, "/export много"))

    def period(request):
        with zipfile.ZipFile(io.BytesIO(request.document.data)) as archive:
            data = json.loads(archive.read("export.json"))
        return (datetime.fromisoformat(data["to"]) - datetime.fromisoformat(data["from"])).days

    assert (period(default), period(sixty)) == (14, 60)
    assert default.document.filename.startswith("trena-export-")
    assert "/export 60" in usage
