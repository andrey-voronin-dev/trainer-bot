"""/start greets a new user with what the bot is for (the trainer also learns about the
«Тренер» tab and /export); a returning user gets a short greeting; /help repeats the list."""
from html import escape

from aiogram.types import ReplyKeyboardMarkup

from conftest import ADMIN_ID, EVIL, api_client, assert_telegram_html, texts, tma_auth

ABOUT = (
    "Здесь всё по тренировкам:\n"
    "— записывать подходы прямо по ходу тренировки\n"
    "— отмечать вес\n"
    "— записываться на занятие к тренеру, бот напомнит за день и за час\n\n"
    "Начать — кнопка «Тренировки» слева от поля ввода."
)
TRAINER_NOTE = "Для тебя ещё вкладка «Тренер» в приложении и команда /export."


def _reply(requests):
    (request,) = [r for r in requests if getattr(r, "text", None)]
    assert_telegram_html(request.text)
    return request


async def test_first_start_explains_the_bot(harness):
    reply = _reply(await harness.send(harness.user(first_name="Аня"), "/start"))

    assert reply.text == f"Привет, Аня!\n\n{ABOUT}"
    assert isinstance(reply.reply_markup, ReplyKeyboardMarkup)
    labels = [b.text for row in reply.reply_markup.keyboard for b in row]
    assert labels == ["Новая тренировка", "Записать вес", "Статистика", "История"]  # the new keyboard


async def test_first_start_of_the_trainer_mentions_trainer_tools(harness):
    reply = _reply(await harness.send(harness.user(user_id=ADMIN_ID, first_name="Андрей"), "/start"))

    assert reply.text == f"Привет, Андрей!\n\n{ABOUT}\n\n{TRAINER_NOTE}"


async def test_repeated_start_welcomes_back_with_the_menu(harness):
    user = harness.user(first_name="Аня")
    await harness.send(user, "/start")

    reply = _reply(await harness.send(user, "/start"))

    assert reply.text == "С возвращением, Аня!"
    assert isinstance(reply.reply_markup, ReplyKeyboardMarkup)


async def test_start_after_the_mini_app_counts_as_returning(harness):
    async with api_client() as client:  # the Mini App registers the user on first request
        assert (await client.get("/api/auth/me", headers=tma_auth(7, "Аня"))).status_code == 200

    reply = _reply(await harness.send(harness.user(user_id=7, first_name="Аня"), "/start"))

    assert reply.text == "С возвращением, Аня!"


async def test_names_are_escaped_in_both_greetings(harness):
    user = harness.user(first_name=EVIL)
    first = _reply(await harness.send(user, "/start"))
    again = _reply(await harness.send(user, "/start"))

    assert first.text.startswith(f"Привет, {escape(EVIL)}!\n\n")
    assert again.text == f"С возвращением, {escape(EVIL)}!"


async def test_help_repeats_the_list(harness):
    user = harness.user()
    await harness.send(user, "/start")
    trainer = harness.user(user_id=ADMIN_ID)
    await harness.send(trainer, "/start")

    assert texts(await harness.send(user, "/help")) == [ABOUT]
    assert texts(await harness.send(trainer, "/help")) == [f"{ABOUT}\n\n{TRAINER_NOTE}"]


async def test_menu_button_is_set_under_the_name_the_texts_use(monkeypatch):
    """/start names the button «Тренировки»: the bot sets it itself, not @BotFather by hand."""
    from aiogram.types import MenuButtonWebApp

    from bot.config import settings
    from bot.main import set_menu_button

    calls = []

    class Bot:
        async def set_chat_menu_button(self, menu_button):
            calls.append(menu_button)

    monkeypatch.setattr(settings, "webapp_url", "https://example.org")
    await set_menu_button(Bot())
    (button,) = calls
    assert isinstance(button, MenuButtonWebApp)
    assert button.text == "Тренировки" and button.web_app.url == "https://example.org"
    assert "«Тренировки»" in ABOUT

    calls.clear()
    monkeypatch.setattr(settings, "webapp_url", "")
    await set_menu_button(Bot())
    assert calls == []
