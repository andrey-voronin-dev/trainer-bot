"""Bug: during step-by-step input a sticker/photo crashed the handler
(message.text is None), and a menu button or another command was saved as the
answer (e.g. workout notes "📊 Статистика", exercise name "/stats")."""
import pytest
from sqlalchemy import select

from bot.db.models import BodyWeightEntry, WorkoutSession, WorkoutSet
from bot.keyboards.inline import WorkoutAction
from conftest import texts

MENU = ["💪 Новая тренировка", "⚖️ Записать вес", "📊 Статистика", "📋 История"]
GUARD_HINT = "жду ответ на вопрос выше"


async def _interrupt(harness, user, kind: str) -> list[str]:
    if kind == "photo":
        return texts(await harness.send_photo(user))
    if kind == "sticker":
        return texts(await harness.send_sticker(user))
    return texts(await harness.send(user, kind))


INTERRUPTIONS = ["photo", "sticker", *MENU, "/stats", "/newworkout"]


@pytest.mark.parametrize("kind", INTERRUPTIONS)
async def test_workout_input_ignores_non_answers(harness, session_factory, kind):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/newworkout")

    # waiting for notes
    (reply,) = await _interrupt(harness, user, kind)
    assert GUARD_HINT in reply
    assert await harness.state(user) == "WorkoutFSM:waiting_for_session_notes"

    await harness.send(user, "Ноги")
    # waiting for exercise name, then for the weight
    (reply,) = await _interrupt(harness, user, kind)
    assert GUARD_HINT in reply
    await harness.send(user, "Присед")
    await harness.send(user, "3")
    await harness.send(user, "10")
    (reply,) = await _interrupt(harness, user, kind)
    assert GUARD_HINT in reply
    assert await harness.state(user) == "WorkoutFSM:waiting_for_weight"
    await harness.send(user, "80")
    await harness.click(user, WorkoutAction(action="finish").pack())

    async with session_factory() as s:
        sessions = (await s.execute(select(WorkoutSession))).scalars().all()
        sets = (await s.execute(select(WorkoutSet).order_by(WorkoutSet.set_no))).scalars().all()
    assert [ws.notes for ws in sessions] == ["Ноги"]
    assert [(x.exercise, x.set_no, x.reps, x.weight_kg) for x in sets] == [
        ("Присед", 1, 10, 80.0), ("Присед", 2, 10, 80.0), ("Присед", 3, 10, 80.0),
    ]


@pytest.mark.parametrize("kind", INTERRUPTIONS)
async def test_bodyweight_input_ignores_non_answers(harness, session_factory, kind):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    (reply,) = await _interrupt(harness, user, kind)
    assert GUARD_HINT in reply
    assert await harness.state(user) == "BodyWeightFSM:waiting_for_weight"

    await harness.send(user, "78,5")
    async with session_factory() as s:
        weights = (await s.execute(select(BodyWeightEntry.weight_kg))).scalars().all()
    assert weights == [78.5]
    assert await harness.state(user) is None


async def test_skip_works_only_for_notes(harness, session_factory):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/newworkout")
    await harness.send(user, "/skip")
    assert await harness.state(user) == "WorkoutFSM:waiting_for_exercise_name"

    (reply,) = texts(await harness.send(user, "/skip"))
    assert GUARD_HINT in reply
    async with session_factory() as s:
        assert (await s.execute(select(WorkoutSet))).scalars().all() == []


async def test_cancel_still_interrupts_input(harness):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    (reply,) = texts(await harness.send(user, "/cancel"))
    assert reply == "Отменено."
    assert await harness.state(user) is None


async def test_menu_buttons_work_normally_outside_input(harness):
    user = harness.user()
    await harness.send(user, "/start")

    (reply,) = texts(await harness.send(user, "📊 Статистика"))
    assert reply.startswith("📊 <b>Твоя статистика</b>")
    (reply,) = texts(await harness.send(user, "⚖️ Записать вес"))
    assert reply.startswith("Введи свой текущий вес")
