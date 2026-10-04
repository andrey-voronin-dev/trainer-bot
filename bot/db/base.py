from contextvars import ContextVar

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from bot.config import settings
from bot.db.migrate import migrate_entries_to_sets, upgrade_schema
from bot.db.models import Base

engine = create_async_engine(settings.database_url, echo=False)
async_session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

# Session of the Telegram update being handled (set by DbSessionMiddleware). The FSM
# storage writes through it: SQLite allows one writer at a time, so a second connection
# would block on the handler's uncommitted changes.
current_session: ContextVar[AsyncSession | None] = ContextVar("current_session", default=None)


async def init_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Existing tables from an older version: add columns the models gained since.
        await conn.run_sync(upgrade_schema, Base.metadata)
        # Legacy "sets × reps × weight" rows -> one row per set (once, marked in `meta`).
        await conn.run_sync(migrate_entries_to_sets)
        # Partial unique index: at most one active booking per slot.
        # Closes the race window between check-then-insert in create_booking.
        await conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_active_slot "
            "ON bookings(slot_time) WHERE status = 'active'"
        ))
