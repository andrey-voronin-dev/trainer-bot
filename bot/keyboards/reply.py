from aiogram.types import KeyboardButton, ReplyKeyboardMarkup

BTN_NEW_WORKOUT = "💪 Новая тренировка"
BTN_BODYWEIGHT = "⚖️ Записать вес"
BTN_STATS = "📊 Статистика"
BTN_HISTORY = "📋 История"

MENU_BUTTONS = frozenset({BTN_NEW_WORKOUT, BTN_BODYWEIGHT, BTN_STATS, BTN_HISTORY})


def main_menu_kb() -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text=BTN_NEW_WORKOUT), KeyboardButton(text=BTN_BODYWEIGHT)],
            [KeyboardButton(text=BTN_STATS), KeyboardButton(text=BTN_HISTORY)],
        ],
        resize_keyboard=True,
        is_persistent=True,
    )
