from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from bot.config import settings
from bot.db.models import Base

engine = create_async_engine(settings.database_url, echo=False)
async_session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def init_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        try:
            await conn.execute(text("ALTER TABLE users ADD COLUMN favorite_exercises TEXT NULL DEFAULT NULL"))
        except Exception:
            pass  # column already exists
        # Partial unique index: at most one active booking per slot.
        # Closes the race window between check-then-insert in create_booking.
        await conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_active_slot "
            "ON bookings(slot_time) WHERE status = 'active'"
        ))
