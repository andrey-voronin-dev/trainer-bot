from html import escape

from aiogram import Router
from aiogram.filters import Command
from aiogram.types import Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.config import settings
from bot.db import queries

router = Router()


def _format_user(u: dict) -> str:
    name = u["first_name"] or "—"
    handle = f"@{u['username']}" if u["username"] else f"id={u['id']}"
    return escape(f"{name} ({handle})")


@router.message(Command("admin_stats"))
async def cmd_admin_stats(message: Message, session: AsyncSession) -> None:
    if message.from_user.id not in settings.admin_id_set:
        return

    stats = await queries.get_global_stats(session)
    top = await queries.get_top_users_by_sessions(session, limit=10)

    top_lines = "\n".join(
        f"  {i}. {_format_user(u)} — {u['sessions']} трен."
        for i, u in enumerate(top, start=1)
    ) or "  Нет данных"

    text = (
        "🛠 <b>Админ-статистика (за всё время)</b>\n\n"
        f"Пользователей: <b>{stats['users']}</b>\n"
        f"Тренировок: <b>{stats['sessions']}</b> "
        f"(завершённых: <b>{stats['sessions_finished']}</b>)\n"
        f"Упражнений записано: <b>{stats['exercises']}</b>\n"
        f"Записей веса тела: <b>{stats['bodyweight_entries']}</b>\n"
        f"Общий тоннаж: <b>{stats['total_volume_kg']:.0f} кг</b>\n\n"
        f"<b>Топ-10 по тренировкам:</b>\n{top_lines}"
    )
    await message.answer(text)
