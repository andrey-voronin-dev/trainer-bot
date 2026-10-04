import hashlib

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardMarkup
from aiogram.utils.keyboard import InlineKeyboardBuilder


class WorkoutAction(CallbackData, prefix="wo"):
    action: str


class StatsAction(CallbackData, prefix="stats"):
    action: str
    page: int = 0


class ExerciseChartAction(CallbackData, prefix="exch"):
    key: str


def add_more_or_finish_kb() -> InlineKeyboardMarkup:
    builder = InlineKeyboardBuilder()
    builder.button(text="➕ Добавить упражнение", callback_data=WorkoutAction(action="add_more"))
    builder.button(text="✅ Завершить тренировку", callback_data=WorkoutAction(action="finish"))
    builder.adjust(1)
    return builder.as_markup()


def stats_menu_kb() -> InlineKeyboardMarkup:
    builder = InlineKeyboardBuilder()
    builder.button(text="🏋️ История тренировок", callback_data=StatsAction(action="sessions"))
    builder.button(text="📈 Динамика веса тела", callback_data=StatsAction(action="bodyweight"))
    builder.button(text="🔍 Рекорды упражнений", callback_data=StatsAction(action="exercises"))
    builder.adjust(1)
    return builder.as_markup()


def exercise_key(name: str) -> str:
    """Short fixed-size id of an exercise name for callback_data.

    Telegram limits callback_data to 64 bytes, and a Cyrillic letter takes 2 bytes,
    so the name itself does not fit; it may also contain the ':' separator.
    The handler maps the key back to the exact name among the user's exercises.
    """
    return hashlib.sha1(name.encode()).hexdigest()[:16]


def exercise_chart_kb(names: list[str]) -> InlineKeyboardMarkup:
    builder = InlineKeyboardBuilder()
    for name in dict.fromkeys(names):
        builder.button(
            text=f"📈 {name}",
            callback_data=ExerciseChartAction(key=exercise_key(name)),
        )
    builder.adjust(1)
    return builder.as_markup()


def history_pagination_kb(page: int, has_next: bool) -> InlineKeyboardMarkup:
    builder = InlineKeyboardBuilder()
    if page > 0:
        builder.button(
            text="⬅️ Назад", callback_data=StatsAction(action="sessions", page=page - 1)
        )
    if has_next:
        builder.button(
            text="Вперёд ➡️", callback_data=StatsAction(action="sessions", page=page + 1)
        )
    return builder.as_markup()
