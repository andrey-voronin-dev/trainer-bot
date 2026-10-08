"""Bug: during step-by-step input (body weight) a sticker/photo crashed the handler
(message.text is None), and a menu button or another command was saved as the answer."""
import pytest
from sqlalchemy import select

from bot.db.models import BodyWeightEntry
from conftest import texts

MENU = ["Новая тренировка", "Записать вес", "Статистика", "История"]
# Labels of keyboards sent before the emoji were dropped: still on people's phones.
OLD_MENU = ["💪 Новая тренировка", "⚖️ Записать вес", "📊 Статистика", "📋 История"]
GUARD_HINT = "жду ответ на вопрос выше"


async def _interrupt(harness, user, kind: str) -> list[str]:
    if kind == "photo":
        return texts(await harness.send_photo(user))
    if kind == "sticker":
        return texts(await harness.send_sticker(user))
    return texts(await harness.send(user, kind))


INTERRUPTIONS = ["photo", "sticker", *MENU, *OLD_MENU, "/stats", "/newworkout"]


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


async def test_cancel_still_interrupts_input(harness):
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    (reply,) = texts(await harness.send(user, "/cancel"))
    assert reply == "Отменено."
    assert await harness.state(user) is None


@pytest.mark.parametrize("menu", [MENU, OLD_MENU], ids=["new labels", "old labels"])
async def test_menu_buttons_work_normally_outside_input(harness, menu):
    user = harness.user()
    await harness.send(user, "/start")
    _, weight, stats, history = menu

    (reply,) = texts(await harness.send(user, stats))
    assert reply.startswith("<b>Твоя статистика</b>")
    (reply,) = texts(await harness.send(user, history))
    assert reply == "История тренировок пуста."
    (reply,) = texts(await harness.send(user, weight))
    assert reply.startswith("Введи свой текущий вес")


async def test_bodyweight_out_of_range_is_asked_again(harness, session_factory):
    """«5» or «780» is a typo: the same bounds as the Mini App, 20–300 kg."""
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    (reply,) = texts(await harness.send(user, "780"))
    assert reply == "Вес — число от 20 до 300, например: 78,5"
    (reply,) = texts(await harness.send(user, "78,5"))
    assert reply.startswith("Вес <b>78,5 кг</b> записан")
