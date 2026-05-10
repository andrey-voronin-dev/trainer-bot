from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardMarkup
from aiogram.utils.keyboard import InlineKeyboardBuilder


class WorkoutAction(CallbackData, prefix="wo"):
    action: str


class StatsAction(CallbackData, prefix="stats"):
    action: str
    page: int = 0


class ExerciseChartAction(CallbackData, prefix="exch"):
    name: str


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


# Telegram callback_data limit is 64 bytes total. Prefix "exch:" + name must fit.
# Truncate exercise names for the callback payload; queries use a LIKE prefix match.
_EXERCISE_NAME_CB_LIMIT = 50


def exercise_chart_kb(names: list[str]) -> InlineKeyboardMarkup:
    builder = InlineKeyboardBuilder()
    seen: set[str] = set()
    for full_name in names:
        cb_name = full_name[:_EXERCISE_NAME_CB_LIMIT]
        if cb_name in seen:
            continue
        seen.add(cb_name)
        builder.button(
            text=f"📈 {full_name}",
            callback_data=ExerciseChartAction(name=cb_name),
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
