from aiogram import Router
from aiogram.filters import Command
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, Message, WebAppInfo

from bot.config import settings
from bot.keyboards.reply import BTN_NEW_WORKOUT, MENU_BUTTON_TEXT, menu_button

router = Router()

OPEN_APP_TEXT = f"Открой приложение кнопкой «{MENU_BUTTON_TEXT}» слева от поля ввода — тренировка записывается там, по подходам."


def open_workout_kb() -> InlineKeyboardMarkup | None:
    if not settings.webapp_url:
        return None
    button = InlineKeyboardButton(text="Открыть тренировку", web_app=WebAppInfo(url=settings.webapp_url))
    return InlineKeyboardMarkup(inline_keyboard=[[button]])


@router.message(menu_button(BTN_NEW_WORKOUT))
@router.message(Command("newworkout"))
async def open_workout(message: Message) -> None:
    """Workouts are logged set by set in the Mini App; the chat only opens it."""
    keyboard = open_workout_kb()
    if keyboard is None:
        await message.answer(OPEN_APP_TEXT)
        return
    await message.answer("Тренировка записывается в приложении — по подходам, одно касание на подход.",
                         reply_markup=keyboard)
