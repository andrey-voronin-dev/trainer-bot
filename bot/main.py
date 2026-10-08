import asyncio
import logging

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.types import MenuButtonWebApp, WebAppInfo

from bot.config import settings
from bot.db.base import async_session_factory, init_db
from bot.fsm_storage import DbStorage
from bot.handlers import admin, bodyweight, common, stats, workout
from bot.keyboards.reply import MENU_BUTTON_TEXT
from bot.middlewares.db import DbSessionMiddleware


def build_dispatcher_and_bot() -> tuple[Bot, Dispatcher]:
    bot = Bot(
        token=settings.bot_token,
        default=DefaultBotProperties(parse_mode=ParseMode.HTML),
    )
    dp = Dispatcher(storage=DbStorage(async_session_factory))
    dp.update.middleware(DbSessionMiddleware())
    # cancel handler must be registered first to intercept any FSM state
    dp.include_router(common.router)
    dp.include_router(admin.router)
    dp.include_router(workout.router)
    dp.include_router(bodyweight.router)
    dp.include_router(stats.router)
    return bot, dp


async def set_menu_button(bot: Bot) -> None:
    """The button left of the message field opens the Mini App under the name the texts use
    (/start says «кнопка «Тренировки»»): set here, not by hand in @BotFather."""
    if not settings.webapp_url:
        return
    try:
        await bot.set_chat_menu_button(
            menu_button=MenuButtonWebApp(text=MENU_BUTTON_TEXT, web_app=WebAppInfo(url=settings.webapp_url)),
        )
    except Exception:
        logging.warning("Could not set the menu button", exc_info=True)


async def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    bot, dp = build_dispatcher_and_bot()
    await init_db()
    await set_menu_button(bot)
    logging.info("Database initialized. Starting bot...")
    await dp.start_polling(bot, allowed_updates=dp.resolve_used_update_types())


if __name__ == "__main__":
    asyncio.run(main())
