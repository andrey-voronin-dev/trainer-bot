from aiogram.types import KeyboardButton, ReplyKeyboardMarkup


def main_menu_kb() -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text="💪 Новая тренировка"), KeyboardButton(text="⚖️ Записать вес")],
            [KeyboardButton(text="📊 Статистика"), KeyboardButton(text="📋 История")],
        ],
        resize_keyboard=True,
        persistent=True,
    )
