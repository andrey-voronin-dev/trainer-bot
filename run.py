import asyncio
import logging

import uvicorn

from bot.db.base import init_db
from bot.main import build_dispatcher_and_bot, set_menu_button
from bot.reminders import reminder_loop
from api.main import app


async def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    await init_db()
    bot, dp = build_dispatcher_and_bot()
    app.state.bot = bot
    await set_menu_button(bot)
    config = uvicorn.Config(app, host="0.0.0.0", port=8080, log_level="info")
    server = uvicorn.Server(config)
    await asyncio.gather(
        dp.start_polling(bot, allowed_updates=dp.resolve_used_update_types()),
        server.serve(),
        reminder_loop(bot),
    )


if __name__ == "__main__":
    asyncio.run(main())
