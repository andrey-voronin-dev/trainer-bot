"""Plans: a person's named list of exercises in order, without sets. They live in the
old template tables (workout_templates, template_exercises); a workout started from a
plan keeps its id in workout_sessions.plan_id.

The queue: the next plan is the one done longest ago. Plans never done in a finished
strength workout of their owner come first, in the order they were created; the rest
follow by the date of their last such workout, oldest first. A workout in progress,
someone else's workout and a deleted one do not count."""
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.db.models import KIND_STRENGTH, TemplateExercise, WorkoutSession, WorkoutTemplate
from bot.db.queries import FINISHED


@dataclass
class QueuedPlan:
    plan: WorkoutTemplate
    last_done: datetime | None  # started_at of the last finished strength workout by it


async def get_plan(session: AsyncSession, plan_id: int) -> WorkoutTemplate | None:
    result = await session.execute(
        select(WorkoutTemplate).where(WorkoutTemplate.id == plan_id).options(selectinload(WorkoutTemplate.exercises))
    )
    return result.scalar_one_or_none()


async def plans_in_queue(session: AsyncSession, user_id: int) -> list[QueuedPlan]:
    plans = (
        await session.execute(
            select(WorkoutTemplate)
            .where(WorkoutTemplate.user_id == user_id)
            .options(selectinload(WorkoutTemplate.exercises))
        )
    ).scalars().all()
    last_done = dict(
        (
            await session.execute(
                select(WorkoutSession.plan_id, func.max(WorkoutSession.started_at))
                .where(
                    WorkoutSession.user_id == user_id,
                    WorkoutSession.plan_id.in_([p.id for p in plans]),
                    WorkoutSession.kind == KIND_STRENGTH,
                    FINISHED,
                )
                .group_by(WorkoutSession.plan_id)
            )
        ).all()
    )
    queued = [QueuedPlan(plan=p, last_done=last_done.get(p.id)) for p in plans]
    queued.sort(key=lambda q: (
        q.last_done is not None, q.last_done or datetime.min, q.plan.created_at or datetime.min, q.plan.id,
    ))
    return queued


def _exercises(names: list[str]) -> list[TemplateExercise]:
    return [
        TemplateExercise(name=name, sets=0, reps=0, weight_kg=0, order=i)
        for i, name in enumerate(dict.fromkeys(names), start=1)
    ]


async def create_plan(session: AsyncSession, user_id: int, name: str, exercises: list[str]) -> WorkoutTemplate:
    plan = WorkoutTemplate(user_id=user_id, name=name, exercises=_exercises(exercises))
    session.add(plan)
    await session.flush()
    return await get_plan(session, plan.id)


async def update_plan(session: AsyncSession, plan: WorkoutTemplate, name: str, exercises: list[str]) -> WorkoutTemplate:
    plan.name = name
    plan.exercises[:] = _exercises(exercises)
    await session.flush()
    return await get_plan(session, plan.id)


async def forget_plan(session: AsyncSession, plan_id: int) -> None:
    """Workouts done by a deleted plan stay; they just no longer point to it."""
    await session.execute(update(WorkoutSession).where(WorkoutSession.plan_id == plan_id).values(plan_id=None))


async def delete_plan(session: AsyncSession, plan: WorkoutTemplate) -> None:
    await forget_plan(session, plan.id)
    await session.delete(plan)
    await session.flush()
