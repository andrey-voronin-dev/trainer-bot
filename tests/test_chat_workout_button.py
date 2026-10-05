"""Spec 3, "Чат": "Новая тренировка" and /newworkout open the Mini App with a web_app
button (WEBAPP_URL); without the setting the bot points to the menu button. The
step-by-step workout dialog is gone."""
import pytest
from aiogram.types import InlineKeyboardMarkup

from bot.config import settings
from bot.handlers.workout import OPEN_APP_TEXT
from conftest import texts

URL = "https://workout.example.amvera.io/"


# "💪 Новая тренировка": the label of keyboards sent before the emoji were dropped.
@pytest.mark.parametrize("text", ["Новая тренировка", "💪 Новая тренировка", "/newworkout"])
async def test_new_workout_opens_the_mini_app(harness, monkeypatch, text):
    monkeypatch.setattr(settings, "webapp_url", URL)
    user = harness.user()
    await harness.send(user, "/start")

    (reply,) = await harness.send(user, text)

    assert isinstance(reply.reply_markup, InlineKeyboardMarkup)
    (button,) = [b for row in reply.reply_markup.inline_keyboard for b in row]
    assert button.web_app is not None and button.web_app.url == URL
    assert button.text == "Открыть тренировку"
    assert await harness.state(user) is None  # no chat dialog any more


@pytest.mark.parametrize("text", ["Новая тренировка", "💪 Новая тренировка", "/newworkout"])
async def test_without_webapp_url_the_bot_points_to_the_menu_button(harness, text):
    assert settings.webapp_url == ""
    user = harness.user()
    await harness.send(user, "/start")

    assert texts(await harness.send(user, text)) == [OPEN_APP_TEXT]


async def test_new_workout_button_does_not_interrupt_body_weight_input(harness, monkeypatch):
    monkeypatch.setattr(settings, "webapp_url", URL)
    user = harness.user()
    await harness.send(user, "/start")
    await harness.send(user, "/bodyweight")

    (reply,) = texts(await harness.send(user, "Новая тренировка"))

    assert "жду ответ на вопрос выше" in reply
    assert await harness.state(user) == "BodyWeightFSM:waiting_for_weight"
