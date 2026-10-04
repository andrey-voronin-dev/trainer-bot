from html import escape

from aiogram import Router
from aiogram.filters import Command, CommandStart, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.types import Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db import queries
from bot.keyboards.reply import MENU_BUTTONS, main_menu_kb
from bot.states.fsm import BodyWeightFSM

router = Router()


@router.message(CommandStart())
async def cmd_start(message: Message, session: AsyncSession) -> None:
    user = message.from_user
    await queries.get_or_create_user(session, user.id, user.username, user.first_name)
    await message.answer(
        f"Привет, {escape(user.first_name)}! 💪\n"
        "Я помогу тебе отслеживать тренировки.\n\n"
        "Используй меню ниже или команды:\n"
        "/newworkout — открыть тренировку в приложении\n"
        "/bodyweight — записать вес тела\n"
        "/stats — статистика\n"
        "/history — история тренировок\n"
        "/cancel — отменить текущее действие",
        reply_markup=main_menu_kb(),
    )


@router.message(Command("help"))
async def cmd_help(message: Message) -> None:
    await message.answer(
        "Команды:\n"
        "/newworkout — открыть тренировку в приложении\n"
        "/bodyweight — записать вес тела\n"
        "/stats — показать статистику\n"
        "/history — история тренировок\n"
        "/cancel — отменить текущее действие"
    )


@router.message(Command("cancel"))
async def cmd_cancel(message: Message, state: FSMContext) -> None:
    current = await state.get_state()
    await state.clear()
    if current is None:
        await message.answer("Нет активных действий.", reply_markup=main_menu_kb())
    else:
        await message.answer("Отменено.", reply_markup=main_menu_kb())


# --- Guard for step-by-step text input ----------------------------------
# While the bot waits for a typed answer (body weight), a sticker/photo (no text),
# a menu button or another command must not be saved as the answer. This router runs
# before the bodyweight router, so the guard intercepts such messages first.

_TEXT_INPUT_STATES = StateFilter(BodyWeightFSM.waiting_for_weight)


def _interrupts_input(message: Message) -> bool:
    text = message.text
    # /cancel is handled above, so any command here is an interruption.
    return text is None or text in MENU_BUTTONS or text.startswith("/")


@router.message(_TEXT_INPUT_STATES, _interrupts_input)
async def input_interrupted(message: Message) -> None:
    await message.answer(
        "Сейчас я жду ответ на вопрос выше — напиши его текстом.\n"
        "Чтобы прервать ввод, отправь /cancel."
    )
