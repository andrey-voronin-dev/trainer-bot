"""Bug: the main menu used `persistent=True`, which Telegram does not know
(the Bot API field is `is_persistent`), so the keyboard was not persistent."""
from bot.keyboards.reply import main_menu_kb


def test_main_menu_is_sent_as_persistent():
    payload = main_menu_kb().model_dump(exclude_none=True)

    assert payload["is_persistent"] is True
    assert "persistent" not in payload
