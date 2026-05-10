from collections.abc import AsyncGenerator

from aiogram import Bot
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db.base import async_session_factory


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    async with async_session_factory() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


def get_bot(request: Request) -> Bot:
    return request.app.state.bot
