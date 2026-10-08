from aiogram import Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db import queries
from bot.keyboards.reply import BTN_BODYWEIGHT, menu_button
from bot.states.fsm import BodyWeightFSM
from bot.timefmt import format_date_msk

router = Router()

MIN_KG, MAX_KG = 20, 300


def format_kg(value: float) -> str:
    """«78,5», «80»: the comma, as in Russian text."""
    return f"{value:g}".replace(".", ",")


@router.message(menu_button(BTN_BODYWEIGHT))
@router.message(Command("bodyweight"))
async def start_bodyweight(message: Message, state: FSMContext) -> None:
    await state.set_state(BodyWeightFSM.waiting_for_weight)
    await message.answer("Введи свой текущий вес тела в кг (например: 78,5):")


@router.message(BodyWeightFSM.waiting_for_weight)
async def handle_bodyweight(message: Message, state: FSMContext, session: AsyncSession) -> None:
    try:
        weight = float(message.text.strip().replace(",", "."))
    except ValueError:
        weight = None
    # the same bounds as the Mini App: «5» or «780» is a typo, not a weight
    if weight is None or not MIN_KG <= weight <= MAX_KG:
        await message.answer(f"Вес — число от {MIN_KG} до {MAX_KG}, например: 78,5")
        return

    entry = await queries.log_bodyweight(session, message.from_user.id, weight)
    await state.clear()
    await message.answer(
        f"Вес <b>{format_kg(weight)} кг</b> записан — {format_date_msk(entry.logged_at)}."
    )
