"""The weekly goal and the streak on the home screen («6 недель подряд», «3/4 на этой неделе»).

A week is Monday to Sunday in Moscow. It counts training days: a Moscow date with at least one
finished strength or boxing workout of the person («другое» does not count, two workouts on
one day are one day). The streak is the weeks in a row that reached the goal; the current week
joins it once reached and does not break it before Sunday is over. The current goal is applied
to every week: there is no history of goals.
"""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db.models import DEFAULT_WEEKLY_GOAL, GOAL_KINDS, User, WorkoutSession
from bot.timefmt import moscow_date, moscow_today


@dataclass(frozen=True)
class GoalStatus:
    goal: int
    done: int  # training days this week so far
    streak: int  # weeks in a row that reached the goal
    best: int  # the longest such run ever
    week_start: date  # Monday of the current week


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def goal_status(days: set[date], goal: int, today: date) -> GoalStatus:
    """The goal against the training days of one person."""
    per_week: dict[date, int] = defaultdict(int)
    for d in days:
        if d <= today:
            per_week[week_start(d)] += 1
    current = week_start(today)
    reached = {w for w, n in per_week.items() if n >= goal}

    streak = 0
    w = current if current in reached else current - timedelta(weeks=1)
    while w in reached:
        streak += 1
        w -= timedelta(weeks=1)

    best = run = 0
    previous: date | None = None
    for w in sorted(reached):
        run = run + 1 if previous is not None and w - previous == timedelta(weeks=1) else 1
        best = max(best, run)
        previous = w
    return GoalStatus(goal=goal, done=per_week.get(current, 0), streak=streak, best=best, week_start=current)


async def training_days(session: AsyncSession, user_ids: list[int]) -> dict[int, set[date]]:
    """Moscow dates of the finished strength and boxing workouts of each person."""
    rows = await session.execute(
        select(WorkoutSession.user_id, WorkoutSession.started_at).where(
            WorkoutSession.user_id.in_(user_ids),
            WorkoutSession.finished_at.isnot(None),
            WorkoutSession.kind.in_(GOAL_KINDS),
        )
    )
    days: dict[int, set[date]] = {uid: set() for uid in user_ids}
    for user_id, started_at in rows:
        days[user_id].add(moscow_date(started_at))
    return days


async def goal_statuses(session: AsyncSession, users: list[User], today: date | None = None) -> dict[int, GoalStatus]:
    today = today or moscow_today()
    days = await training_days(session, [u.id for u in users])
    return {u.id: goal_status(days[u.id], u.weekly_goal or DEFAULT_WEEKLY_GOAL, today) for u in users}


async def user_goal_status(session: AsyncSession, user: User, today: date | None = None) -> GoalStatus:
    return (await goal_statuses(session, [user], today))[user.id]


async def set_weekly_goal(session: AsyncSession, user: User, goal: int) -> None:
    """`user` belongs to `session`."""
    user.weekly_goal = goal
    await session.commit()

