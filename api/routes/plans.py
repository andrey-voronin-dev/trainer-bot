"""Plans (a name and exercises in order) of one person, in the order of their queue: the
first one is the next to do. Everyone manages their own plans; the trainer (ADMIN_IDS)
also anyone's, with ?user_id= / "user_id"."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user
from api.deps import get_db_session
from api.participants import is_trainer
from api.schemas import NewPlanRequest, PlanRequest, PlanSchema
from bot.db import plans
from bot.db.models import User, WorkoutTemplate
from bot.exercises import clean_name
from bot.timefmt import moscow_date

router = APIRouter()


def _payload(queued: plans.QueuedPlan) -> PlanSchema:
    plan = queued.plan
    return PlanSchema(
        id=plan.id, user_id=plan.user_id, name=plan.name, created_at=plan.created_at,
        exercises=[ex.name for ex in plan.exercises],
        last_done=moscow_date(queued.last_done).isoformat() if queued.last_done else None,
    )


async def _owner(db: AsyncSession, user: User, user_id: int | None) -> int:
    if user_id is None or user_id == user.id:
        return user.id
    if not is_trainer(user):
        raise HTTPException(status_code=403, detail="Only the trainer can see other people's plans")
    if await db.get(User, user_id) is None:
        raise HTTPException(status_code=404, detail=f"User {user_id} not found")
    return user_id


async def _plan_for(db: AsyncSession, plan_id: int, user: User) -> WorkoutTemplate:
    plan = await plans.get_plan(db, plan_id)
    if plan is None or (plan.user_id != user.id and not is_trainer(user)):
        raise HTTPException(status_code=404, detail="Plan not found")
    return plan


async def _queued(db: AsyncSession, plan: WorkoutTemplate) -> PlanSchema:
    return _payload(next(q for q in await plans.plans_in_queue(db, plan.user_id) if q.plan.id == plan.id))


@router.get("/plans", response_model=list[PlanSchema])
async def list_plans(
    user_id: int | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[PlanSchema]:
    owner = await _owner(db, current_user, user_id)
    return [_payload(q) for q in await plans.plans_in_queue(db, owner)]


@router.post("/plans", response_model=PlanSchema, status_code=201)
async def new_plan(
    body: NewPlanRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> PlanSchema:
    owner = await _owner(db, current_user, body.user_id)
    plan = await plans.create_plan(db, owner, body.name, [clean_name(n) for n in body.exercises])
    return await _queued(db, plan)


@router.put("/plans/{plan_id}", response_model=PlanSchema)
async def edit_plan(
    plan_id: int,
    body: PlanRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> PlanSchema:
    plan = await _plan_for(db, plan_id, current_user)
    plan = await plans.update_plan(db, plan, body.name, [clean_name(n) for n in body.exercises])
    return await _queued(db, plan)


@router.delete("/plans/{plan_id}", status_code=204)
async def delete_plan(
    plan_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    """The plan goes; workouts done by it stay, without the link to it."""
    plan = await _plan_for(db, plan_id, current_user)
    await plans.delete_plan(db, plan)
