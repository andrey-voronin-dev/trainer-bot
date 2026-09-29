from html import escape

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db import queries
from bot.keyboards.inline import WorkoutAction, add_more_or_finish_kb
from bot.keyboards.reply import BTN_NEW_WORKOUT, main_menu_kb
from bot.states.fsm import WorkoutFSM

router = Router()


@router.message(F.text == BTN_NEW_WORKOUT)
@router.message(Command("newworkout"))
async def start_workout(message: Message, state: FSMContext) -> None:
    await state.set_state(WorkoutFSM.waiting_for_session_notes)
    await message.answer(
        "Начинаем тренировку! 💪\n"
        "Напиши название или заметку для этой тренировки, или отправь /skip чтобы пропустить."
    )


@router.message(WorkoutFSM.waiting_for_session_notes, Command("skip"))
async def handle_notes_skip(message: Message, state: FSMContext, session: AsyncSession) -> None:
    ws = await queries.create_workout_session(session, message.from_user.id, None)
    await state.update_data(session_id=ws.id, exercise_order=0)
    await state.set_state(WorkoutFSM.waiting_for_exercise_name)
    await message.answer("Назови первое упражнение (например: Жим лёжа):")


@router.message(WorkoutFSM.waiting_for_session_notes)
async def handle_notes(message: Message, state: FSMContext, session: AsyncSession) -> None:
    ws = await queries.create_workout_session(session, message.from_user.id, message.text)
    await state.update_data(session_id=ws.id, exercise_order=0)
    await state.set_state(WorkoutFSM.waiting_for_exercise_name)
    await message.answer("Назови первое упражнение (например: Жим лёжа):")


@router.message(WorkoutFSM.waiting_for_exercise_name)
async def handle_exercise_name(message: Message, state: FSMContext) -> None:
    await state.update_data(exercise_name=message.text.strip())
    await state.set_state(WorkoutFSM.waiting_for_sets)
    await message.answer("Сколько подходов?")


@router.message(WorkoutFSM.waiting_for_sets)
async def handle_sets(message: Message, state: FSMContext) -> None:
    if not message.text.strip().isdigit():
        await message.answer("Введи целое число, например: 4")
        return
    await state.update_data(sets=int(message.text.strip()))
    await state.set_state(WorkoutFSM.waiting_for_reps)
    await message.answer("Повторений в подходе?")


@router.message(WorkoutFSM.waiting_for_reps)
async def handle_reps(message: Message, state: FSMContext) -> None:
    if not message.text.strip().isdigit():
        await message.answer("Введи целое число, например: 8")
        return
    await state.update_data(reps=int(message.text.strip()))
    await state.set_state(WorkoutFSM.waiting_for_weight)
    await message.answer("Рабочий вес в кг? (например: 80 или 82.5)")


@router.message(WorkoutFSM.waiting_for_weight)
async def handle_weight(message: Message, state: FSMContext, session: AsyncSession) -> None:
    try:
        weight = float(message.text.strip().replace(",", "."))
        if weight < 0:
            raise ValueError
    except ValueError:
        await message.answer("Введи число ≥ 0, например: 80, 82.5 или 0 (вес тела)")
        return

    data = await state.get_data()
    order = data.get("exercise_order", 0)

    await queries.add_exercise(
        session,
        session_id=data["session_id"],
        name=data["exercise_name"],
        sets=data["sets"],
        reps=data["reps"],
        weight_kg=weight,
        order=order,
    )
    await state.update_data(exercise_order=order + 1)
    await state.set_state(WorkoutFSM.asking_to_add_more)

    await message.answer(
        f"Сохранено: <b>{escape(data['exercise_name'])}</b> — {data['sets']}×{data['reps']} @ {weight} кг\n\n"
        "Что дальше?",
        reply_markup=add_more_or_finish_kb(),
    )


@router.callback_query(WorkoutFSM.asking_to_add_more, WorkoutAction.filter(F.action == "add_more"))
async def cb_add_more(callback: CallbackQuery, state: FSMContext) -> None:
    await state.set_state(WorkoutFSM.waiting_for_exercise_name)
    await callback.message.edit_text("Назови следующее упражнение:")
    await callback.answer()


@router.callback_query(WorkoutFSM.asking_to_add_more, WorkoutAction.filter(F.action == "finish"))
async def cb_finish(callback: CallbackQuery, state: FSMContext, session: AsyncSession) -> None:
    data = await state.get_data()
    await queries.close_workout_session(session, data["session_id"])
    n = data.get("exercise_order", 0)
    await state.clear()
    await callback.message.edit_text(
        f"Тренировка завершена! Записано упражнений: {n}. Отличная работа! 🎉"
    )
    await callback.message.answer("Главное меню:", reply_markup=main_menu_kb())
    await callback.answer()
