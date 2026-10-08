"""The dialog state (body weight input) lives in the database and survives a restart."""
from aiogram.fsm.storage.base import StorageKey
from sqlalchemy import func, select

from bot.db.models import FsmRecord
from bot.fsm_storage import DbStorage
from conftest import texts


async def _count(session_factory, model) -> int:
    async with session_factory() as s:
        return (await s.execute(select(func.count()).select_from(model))).scalar_one()


# --- Bot ---

async def test_bodyweight_input_survives_restart(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    await harness.restart()
    (reply,) = texts(await harness.send(user, "81,5"))

    assert "81,5 кг" in reply
    assert await harness.state(user) is None


async def test_storage_keeps_chats_apart_and_removes_cleared_rows(session_factory):
    storage = DbStorage(session_factory)
    alice = StorageKey(bot_id=1, chat_id=10, user_id=10)
    bob = StorageKey(bot_id=1, chat_id=20, user_id=20)

    await storage.set_state(alice, "WorkoutFSM:waiting_for_sets")
    await storage.update_data(alice, {"exercises": [{"name": "Жим лёжа"}]})
    await storage.set_state(bob, "BodyWeightFSM:waiting_for_weight")

    fresh = DbStorage(session_factory)  # e.g. after a restart
    assert await fresh.get_state(alice) == "WorkoutFSM:waiting_for_sets"
    assert await fresh.get_data(alice) == {"exercises": [{"name": "Жим лёжа"}]}
    assert await fresh.get_data(bob) == {}

    await fresh.set_state(alice, None)
    await fresh.set_data(alice, {})
    assert await fresh.get_state(alice) is None
    assert await _count(session_factory, FsmRecord) == 1  # only bob's row is left
