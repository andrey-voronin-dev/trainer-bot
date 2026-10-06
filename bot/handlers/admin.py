from html import escape

from aiogram import F, Router
from aiogram.filters import Command, CommandObject
from aiogram.types import BufferedInputFile, Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot.config import settings
from bot.db import queries
from bot.export import DEFAULT_DAYS, MAX_DAYS, build_export, export_caption
from bot.importer import MAX_BYTES, ImportFileError, parse, report, run_import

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
        "<b>Админ-статистика (за всё время)</b>\n\n"
        f"Пользователей: <b>{stats['users']}</b>\n"
        f"Тренировок: <b>{stats['sessions']}</b> "
        f"(завершённых: <b>{stats['sessions_finished']}</b>)\n"
        f"Подходов записано: <b>{stats['sets']}</b>\n"
        f"Записей веса тела: <b>{stats['bodyweight_entries']}</b>\n"
        f"Общий тоннаж: <b>{stats['total_volume_kg']:.0f} кг</b>\n\n"
        f"<b>Топ-10 по тренировкам:</b>\n{top_lines}"
    )
    await message.answer(text)


@router.message(Command("export"))
async def cmd_export(message: Message, command: CommandObject, session: AsyncSession) -> None:
    """/export (last 14 days) or /export 60: the archive for the external analysis base."""
    if message.from_user.id not in settings.admin_id_set:
        return
    days = DEFAULT_DAYS
    if command.args:
        arg = command.args.strip()
        if not arg.isdigit() or not 1 <= int(arg) <= MAX_DAYS:
            await message.answer(f"Использование: /export или /export 60 — число дней от 1 до {MAX_DAYS}.")
            return
        days = int(arg)
    export = await build_export(session, days)
    await message.answer_document(BufferedInputFile(export.content, export.filename), caption=export_caption(export))


@router.message(Command("import"), F.document)
async def cmd_import(message: Message, session: AsyncSession) -> None:
    """trena-import-*.json sent with the caption /import: past workouts and weight from the
    external base. Days already in the bot are skipped; the same file twice adds nothing."""
    if message.from_user.id not in settings.admin_id_set:
        return
    if (message.document.file_size or 0) > MAX_BYTES:
        await message.answer("Файл больше 5 МБ — не принят.")
        return
    raw = (await message.bot.download(message.document)).read()
    try:
        results = await run_import(session, parse(raw), trainer_id=message.from_user.id)
    except ImportFileError as e:
        await message.answer(escape(f"Импорт не выполнен, ничего не записано: {e}"))
        return
    await message.answer(escape(report(results)))


@router.message(Command("import"))
async def cmd_import_help(message: Message) -> None:
    if message.from_user.id not in settings.admin_id_set:
        return
    await message.answer("Пришли файл trena-import-*.json с подписью /import.")
