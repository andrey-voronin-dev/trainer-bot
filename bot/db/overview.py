"""What the trainer sees about each client at a glance (TR16, TR18): weight and its weekly change,
the last workout, the weekly goal and the streak.

Weight: the last entry of a Moscow day stands for the day. «Среднее за 7 дней» — the mean of
the days from today back six days; «за неделю» — that mean minus the same mean a week earlier.
Either is None when its days have no entries. The app computes the same for its weight screen
(webapp/src/lib/weight.ts).
"""
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.db.goal import GoalStatus, goal_statuses
from bot.db.models import BodyWeightEntry, User, WorkoutSession
from bot.timefmt import moscow_date, moscow_today


@dataclass(frozen=True)
class WeightSummary:
    kg: float  # the last entry
    day: date  # its Moscow date
    avg7: float | None
    week_change: float | None


def _round1(value: float) -> float:
    """Half up, as the app rounds (Math.round): 82.25 → 82.3."""
    return float(Decimal(repr(value)).quantize(Decimal("0.1"), ROUND_HALF_UP))


def _mean(values: list[float]) -> float | None:
    return _round1(sum(values) / len(values)) if values else None


def weight_summary(entries: list[tuple[date, float]], today: date) -> WeightSummary | None:
    """entries: (Moscow date, kg) in the order they were logged."""
    if not entries:
        return None
    by_day: dict[date, float] = {}
    for day, kg in entries:
        by_day[day] = kg  # the last one of the day

    def avg7(end: date) -> float | None:
        return _mean([kg for day, kg in by_day.items() if end - timedelta(days=6) <= day <= end])

    now, before = avg7(today), avg7(today - timedelta(days=7))
    change = _round1(now - before) if now is not None and before is not None else None
    last_day, last_kg = entries[-1]
    return WeightSummary(kg=last_kg, day=last_day, avg7=now, week_change=change)


@dataclass(frozen=True)
class ClientOverview:
    user: User
    weight: WeightSummary | None
    last_workout: WorkoutSession | None
    goal: GoalStatus


async def clients_overview(session: AsyncSession, exclude: set[int], today: date | None = None) -> list[ClientOverview]:
    """Everyone but `exclude` (the trainers), the ones who trained lately first."""
    today = today or moscow_today()
    users = [u for u in (await session.execute(select(User))).scalars().all() if u.id not in exclude]
    ids = [u.id for u in users]
    if not ids:
        return []

    weights: dict[int, list[tuple[date, float]]] = {uid: [] for uid in ids}
    rows = await session.execute(
        select(BodyWeightEntry.user_id, BodyWeightEntry.logged_at, BodyWeightEntry.weight_kg)
        .where(BodyWeightEntry.user_id.in_(ids))
        .order_by(BodyWeightEntry.logged_at, BodyWeightEntry.id)
    )
    for user_id, logged_at, kg in rows:
        weights[user_id].append((moscow_date(logged_at), float(kg)))

    last_start = (
        select(WorkoutSession.user_id, func.max(WorkoutSession.started_at).label("started_at"))
        .where(WorkoutSession.user_id.in_(ids), WorkoutSession.finished_at.isnot(None))
        .group_by(WorkoutSession.user_id)
        .subquery()
    )
    last = (await session.execute(
        select(WorkoutSession)
        .join(last_start, (WorkoutSession.user_id == last_start.c.user_id) & (WorkoutSession.started_at == last_start.c.started_at))
        .where(WorkoutSession.finished_at.isnot(None))
        .options(selectinload(WorkoutSession.exercise_list), selectinload(WorkoutSession.sets))
    )).scalars().all()
    last_by_user = {ws.user_id: ws for ws in last}

    goals = await goal_statuses(session, users, today)
    result = [
        ClientOverview(user=u, weight=weight_summary(weights[u.id], today), last_workout=last_by_user.get(u.id), goal=goals[u.id])
        for u in users
    ]
    result.sort(key=lambda c: (c.last_workout is None, -(c.last_workout.started_at.timestamp() if c.last_workout else 0), c.user.first_name))
    return result
