import json
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from aiogram.fsm.state import State
from aiogram.fsm.storage.base import BaseStorage, StateType, StorageKey
from sqlalchemy import delete, select
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from bot.db.base import current_session
from bot.db.models import FsmRecord


class DbStorage(BaseStorage):
    """FSM storage in the bot's database (instead of MemoryStorage), so a half-entered
    workout and the "finish" button keep working after a restart or deploy.

    Inside a handler it uses the handler's session, so FSM changes are committed (or
    rolled back) together with the handler's own changes."""

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory

    @asynccontextmanager
    async def _session(self) -> AsyncIterator[AsyncSession]:
        session = current_session.get()
        if session is not None:
            yield session  # committed by DbSessionMiddleware
            return
        async with self._session_factory() as own:
            yield own
            await own.commit()

    @staticmethod
    def _key(key: StorageKey) -> str:
        parts = (key.bot_id, key.chat_id, key.user_id, key.thread_id, key.business_connection_id, key.destiny)
        return ":".join("" if part is None else str(part) for part in parts)

    async def _write(self, key: StorageKey, **values: Any) -> None:
        record_key = self._key(key)
        async with self._session() as session:
            await session.execute(
                sqlite_insert(FsmRecord)
                .values(key=record_key, **values)
                .on_conflict_do_update(index_elements=[FsmRecord.key], set_=values)
            )
            # state.clear() ends with no state and no data: drop the row instead of keeping it.
            await session.execute(
                delete(FsmRecord).where(
                    FsmRecord.key == record_key, FsmRecord.state.is_(None), FsmRecord.data == "{}"
                )
            )

    async def _read(self, key: StorageKey) -> tuple[str | None, str] | None:
        # Column select, not session.get(): the identity map could hold a stale
        # FsmRecord after the Core upsert above.
        async with self._session() as session:
            row = (
                await session.execute(
                    select(FsmRecord.state, FsmRecord.data).where(FsmRecord.key == self._key(key))
                )
            ).first()
        return (row.state, row.data) if row else None

    async def set_state(self, key: StorageKey, state: StateType = None) -> None:
        await self._write(key, state=state.state if isinstance(state, State) else state)

    async def get_state(self, key: StorageKey) -> str | None:
        row = await self._read(key)
        return row[0] if row else None

    async def set_data(self, key: StorageKey, data: dict[str, Any]) -> None:
        await self._write(key, data=json.dumps(data, ensure_ascii=False))

    async def get_data(self, key: StorageKey) -> dict[str, Any]:
        row = await self._read(key)
        return json.loads(row[1]) if row else {}

    async def close(self) -> None:
        pass
