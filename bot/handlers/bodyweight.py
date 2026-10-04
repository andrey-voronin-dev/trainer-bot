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


@router.message(menu_button(BTN_BODYWEIGHT))
@router.message(Command("bodyweight"))
async def start_bodyweight(message: Message, state: FSMContext) -> None:
    await state.set_state(BodyWeightFSM.waiting_for_weight)
    await message.answer("Введи свой текущий вес тела в кг (например: 78.5):")


@router.message(BodyWeightFSM.waiting_for_weight)
async def handle_bodyweight(message: Message, state: FSMContext, session: AsyncSession) -> None:
    try:
        weight = float(message.text.strip().replace(",", "."))
        if weight <= 0:
            raise ValueError
    except ValueError:
        await message.answer("Введи число, например: 78.5")
        return

    entry = await queries.log_bodyweight(session, message.from_user.id, weight)
    await state.clear()
    await message.answer(
        f"Вес <b>{weight} кг</b> записан — {format_date_msk(entry.logged_at)}."
    )
