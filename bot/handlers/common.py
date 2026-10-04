from html import escape

from aiogram import Router
from aiogram.filters import Command, CommandStart, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.types import Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db import queries
from bot.keyboards.reply import MENU_BUTTONS, main_menu_kb
from bot.states.fsm import BodyWeightFSM, WorkoutFSM

router = Router()


@router.message(CommandStart())
async def cmd_start(message: Message, session: AsyncSession) -> None:
    user = message.from_user
    await queries.get_or_create_user(session, user.id, user.username, user.first_name)
    await message.answer(
        f"Привет, {escape(user.first_name)}! 💪\n"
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


# --- Guard for step-by-step text input ----------------------------------
# While the bot waits for a typed answer, a sticker/photo (no text), a menu button
# or another command must not be saved as the answer. This router runs before the
# workout/bodyweight routers, so the guard intercepts such messages first.

_TEXT_INPUT_STATES = StateFilter(
    WorkoutFSM.waiting_for_session_notes,
    WorkoutFSM.waiting_for_exercise_name,
    WorkoutFSM.waiting_for_sets,
    WorkoutFSM.waiting_for_reps,
    WorkoutFSM.waiting_for_weight,
    BodyWeightFSM.waiting_for_weight,
)


def _interrupts_input(message: Message, raw_state: str | None) -> bool:
    text = message.text
    if text is None:
        return True
    if text in MENU_BUTTONS:
        return True
    if text.startswith("/"):
        command = text.split(maxsplit=1)[0].split("@", 1)[0]
        # /skip is a valid answer only to the notes question; /cancel is handled above.
        return not (command == "/skip" and raw_state == WorkoutFSM.waiting_for_session_notes.state)
    return False


@router.message(_TEXT_INPUT_STATES, _interrupts_input)
async def input_interrupted(message: Message) -> None:
    await message.answer(
        "Сейчас я жду ответ на вопрос выше — напиши его текстом.\n"
        "Чтобы прервать ввод, отправь /cancel."
    )
