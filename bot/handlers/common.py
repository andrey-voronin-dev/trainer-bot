from html import escape

from aiogram import Router
from aiogram.filters import Command, CommandStart, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.types import Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.config import settings
from bot.db import queries
from bot.db.models import User
from bot.keyboards.reply import MENU_BUTTON_TEXT, is_menu_button, main_menu_kb
from bot.states.fsm import BodyWeightFSM

router = Router()


# What the bot is for: the first /start and /help. Plain text, no user input inside.
ABOUT = (
    "Здесь всё по тренировкам:\n"
    "— записывать подходы прямо по ходу тренировки\n"
    "— отмечать вес\n"
    "— записываться на занятие к тренеру, бот напомнит за день и за час\n\n"
    f"Начать — кнопка «{MENU_BUTTON_TEXT}» слева от поля ввода."
)
TRAINER_NOTE = "Для тебя ещё вкладка «Тренер» в приложении и команда /export."


def about_text(user_id: int) -> str:
    if user_id in settings.admin_id_set:
        return f"{ABOUT}\n\n{TRAINER_NOTE}"
    return ABOUT


@router.message(CommandStart())
async def cmd_start(message: Message, session: AsyncSession) -> None:
    user = message.from_user
    known = await session.get(User, user.id) is not None  # e.g. opened the Mini App before
    await queries.get_or_create_user(session, user.id, user.username, user.first_name)
    name = escape(user.first_name)
    text = f"С возвращением, {name}!" if known else f"Привет, {name}!\n\n{about_text(user.id)}"
    await message.answer(text, reply_markup=main_menu_kb())


@router.message(Command("help"))
async def cmd_help(message: Message) -> None:
    await message.answer(about_text(message.from_user.id))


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
    return text is None or is_menu_button(text) or text.startswith("/")


@router.message(_TEXT_INPUT_STATES, _interrupts_input)
async def input_interrupted(message: Message) -> None:
    await message.answer(
        "Сейчас я жду ответ на вопрос выше — напиши его текстом.\n"
        "Чтобы прервать ввод, отправь /cancel."
    )
