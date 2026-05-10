from aiogram import Router
from aiogram.filters import Command, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.types import Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db import queries
from bot.keyboards.reply import main_menu_kb

router = Router()


@router.message(CommandStart())
async def cmd_start(message: Message, session: AsyncSession) -> None:
    user = message.from_user
    await queries.get_or_create_user(session, user.id, user.username, user.first_name)
    await message.answer(
        f"Привет, {user.first_name}! 💪\n"
        "Я помогу тебе отслеживать тренировки.\n\n"
        "Используй меню ниже или команды:\n"
        "/newworkout — новая тренировка\n"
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
        "/newworkout — начать новую тренировку\n"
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
