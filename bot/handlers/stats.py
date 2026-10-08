from html import escape

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.types import BufferedInputFile, CallbackQuery, Message
from sqlalchemy.ext.asyncio import AsyncSession

from bot import charts
from bot.db import queries
from bot.keyboards.inline import (
    ExerciseChartAction,
    StatsAction,
    exercise_chart_kb,
    exercise_key,
    history_pagination_kb,
    stats_menu_kb,
)
from bot.keyboards.reply import BTN_HISTORY, BTN_STATS, menu_button
from bot.setfmt import format_sets
from bot.handlers.bodyweight import format_kg
from bot.timefmt import format_date_msk, to_msk

router = Router()

PAGE_SIZE = 5
# How a workout recorded as a note (no sets) is titled in the history.
NOTE_KIND_TITLES = {"boxing": "Бокс", "other": "Другое"}


def _record(r: dict) -> str:
    """«82,5 кг»; an exercise with the body's own weight (0 kg) — by its reps."""
    if not r["max_weight"]:
        return f"свой вес × {r['reps']}"
    return f"{format_kg(r['max_weight'])} кг"


@router.message(menu_button(BTN_STATS))
@router.message(Command("stats"))
async def cmd_stats(message: Message, session: AsyncSession) -> None:
    uid = message.from_user.id
    total = await queries.get_session_count(session, uid)
    prs = await queries.get_exercise_prs(session, uid)
    bw_list = await queries.get_bodyweight_history(session, uid, limit=1)

    pr_lines = "\n".join(
        f"  • {escape(r['name'])}: {_record(r)}"
        for r in prs[:5]
    ) or "  Пока нет данных"

    bw_line = f"{format_kg(bw_list[0].weight_kg)} кг" if bw_list else "Не записан"

    text = (
        "<b>Твоя статистика</b>\n\n"
        f"Всего тренировок: <b>{total}</b>\n"
        f"Последний вес тела: <b>{bw_line}</b>\n\n"
        f"Топ рекорды (макс. вес):\n{pr_lines}"
    )
    await message.answer(text, reply_markup=stats_menu_kb())


@router.message(menu_button(BTN_HISTORY))
@router.message(Command("history"))
async def cmd_history(message: Message, session: AsyncSession) -> None:
    await _send_history_page(message, session, page=0, edit=False)


@router.callback_query(StatsAction.filter(F.action == "sessions"))
async def cb_history_page(
    callback: CallbackQuery, callback_data: StatsAction, session: AsyncSession
) -> None:
    await _send_history_page(callback.message, session, page=callback_data.page, edit=True)
    await callback.answer()


@router.callback_query(StatsAction.filter(F.action == "bodyweight"))
async def cb_bodyweight_trend(callback: CallbackQuery, session: AsyncSession) -> None:
    uid = callback.from_user.id
    entries = await queries.get_bodyweight_series(session, uid, limit=60)
    if not entries:
        await callback.answer("Нет записей веса тела.", show_alert=True)
        return
    if len(entries) < 2:
        e = entries[0]
        await callback.message.answer(
            f"<b>Вес тела</b>\n\nПока только одна запись: "
            f"{format_date_msk(e.logged_at)} — {format_kg(e.weight_kg)} кг.\n"
            "Добавь ещё пару — построю график."
        )
        await callback.answer()
        return
    png = charts.render_bodyweight([(to_msk(e.logged_at), e.weight_kg) for e in entries])
    await callback.message.answer_photo(
        BufferedInputFile(png, "bodyweight.png"),
        caption="Динамика веса тела",
    )
    await callback.answer()


@router.callback_query(StatsAction.filter(F.action == "exercises"))
async def cb_exercise_prs(callback: CallbackQuery, session: AsyncSession) -> None:
    uid = callback.from_user.id
    prs = await queries.get_exercise_prs(session, uid)
    if not prs:
        await callback.answer("Нет записей упражнений.", show_alert=True)
        return
    lines = "\n".join(
        f"  • {escape(r['name'])}: {_record(r)}" for r in prs
    )
    kb = exercise_chart_kb([r["name"] for r in prs[:8]])
    await callback.message.answer(
        f"<b>Рекорды по упражнениям:</b>\n\n{lines}\n\n"
        "Нажми на упражнение, чтобы увидеть график прогресса:",
        reply_markup=kb,
    )
    await callback.answer()



@router.callback_query(ExerciseChartAction.filter())
async def cb_exercise_chart(
    callback: CallbackQuery,
    callback_data: ExerciseChartAction,
    session: AsyncSession,
) -> None:
    uid = callback.from_user.id
    prs = await queries.get_exercise_prs(session, uid)
    name = next((r["name"] for r in prs if exercise_key(r["name"]) == callback_data.key), None)
    rows = []
    if name is not None:
        name, rows = await queries.get_exercise_progress(session, uid, name, limit=30)
    if not rows:
        await callback.answer("Нет данных по этому упражнению.", show_alert=True)
        return
    if len(rows) < 2:
        d, w = rows[0]
        await callback.message.answer(
            f"<b>{escape(name)}</b>\n\nПока только одна тренировка: "
            f"{format_date_msk(d)} — {format_kg(w)} кг.\n"
            "Сделай ещё — построю график."
        )
        await callback.answer()
        return
    png = charts.render_exercise_progress(name, [(to_msk(d), w) for d, w in rows])
    await callback.message.answer_photo(
        BufferedInputFile(png, "progress.png"),
        caption=f"Прогресс: {escape(name)}",
    )
    await callback.answer()


async def _send_history_page(
    message: Message, session: AsyncSession, page: int, edit: bool
) -> None:
    uid = message.chat.id
    sessions = await queries.get_recent_sessions(session, uid, limit=PAGE_SIZE, offset=page * PAGE_SIZE)

    if not sessions:
        text = "История тренировок пуста."
        kb = None
    else:
        total = await queries.get_session_count(session, uid)
        has_next = total > (page + 1) * PAGE_SIZE
        kb = history_pagination_kb(page, has_next)

        lines = []
        for i, ws in enumerate(sessions, start=page * PAGE_SIZE + 1):
            date_str = format_date_msk(ws.started_at)
            if ws.kind in NOTE_KIND_TITLES:  # boxing and the like: just the text
                lines.append(f"{i}. {date_str} — {NOTE_KIND_TITLES[ws.kind]} — {escape(ws.notes or '')}")
                continue
            title = f'"{escape(ws.notes)}"' if ws.notes else f"#{ws.id}"
            by_exercise: dict[str, list] = {}
            for s in queries.ordered_sets(ws):
                by_exercise.setdefault(s.exercise, []).append(s)
            ex_lines = "\n".join(
                f"    • {escape(name)}: {format_sets(sets)}" for name, sets in by_exercise.items()
            )
            ex_block = f"\n{ex_lines}" if ex_lines else ""
            lines.append(f"{i}. {date_str} — {title} ({len(by_exercise)} упр.){ex_block}")

        text = "<b>История тренировок:</b>\n\n" + "\n\n".join(lines)

    if edit:
        await message.edit_text(text, reply_markup=kb)
    else:
        await message.answer(text, reply_markup=kb)
