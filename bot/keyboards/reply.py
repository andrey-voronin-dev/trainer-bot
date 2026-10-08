import re
from collections.abc import Callable

from aiogram.types import KeyboardButton, Message, ReplyKeyboardMarkup

# The button left of the message field that opens the Mini App; the bot sets it itself on
# start (bot/main.py), so the texts that name it are always right.
MENU_BUTTON_TEXT = "Тренировки"

BTN_NEW_WORKOUT = "Новая тренировка"
BTN_BODYWEIGHT = "Записать вес"
BTN_STATS = "Статистика"
BTN_HISTORY = "История"

MENU_BUTTONS = frozenset({BTN_NEW_WORKOUT, BTN_BODYWEIGHT, BTN_STATS, BTN_HISTORY})

# Keyboards sent before the emoji were dropped stay on people's phones and keep sending
# the old labels, e.g. "<flexed biceps> Новая тренировка": a menu button is recognised
# with or without a pictograph in front.
_PICTOGRAPHS = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]")


def menu_label(text: str | None) -> str | None:
    """The button label without pictographs: old and new labels compare equal."""
    return None if text is None else _PICTOGRAPHS.sub("", text).strip()


def is_menu_button(text: str | None) -> bool:
    return menu_label(text) in MENU_BUTTONS


def menu_button(label: str) -> Callable[[Message], bool]:
    """Message filter for a reply-keyboard button, old label or new."""
    return lambda message: menu_label(message.text) == label


def main_menu_kb() -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text=BTN_NEW_WORKOUT), KeyboardButton(text=BTN_BODYWEIGHT)],
            [KeyboardButton(text=BTN_STATS), KeyboardButton(text=BTN_HISTORY)],
        ],
        resize_keyboard=True,
        is_persistent=True,
    )
