"""The weekly goal and the streak: the person sees and changes their own, the trainer anyone's."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user
from api.deps import get_db_session
from api.routes.admin import require_admin
from api.schemas import GoalSchema, GoalUpdateRequest
from bot.db.goal import GoalStatus, set_weekly_goal, user_goal_status
from bot.db.models import User

router = APIRouter()


def goal_schema(status: GoalStatus) -> GoalSchema:
    return GoalSchema(
        goal=status.goal, done=status.done, streak=status.streak, best=status.best,
        week_start=status.week_start.isoformat(),
    )


async def _client(db: AsyncSession, client_id: int) -> User:
    client = await db.get(User, client_id)
    if client is None:
        raise HTTPException(status_code=404, detail="User not found")
    return client


@router.get("/goal", response_model=GoalSchema)
async def get_goal(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> GoalSchema:
    return goal_schema(await user_goal_status(db, current_user))


@router.put("/goal", response_model=GoalSchema)
async def put_goal(
    body: GoalUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> GoalSchema:
    me = await _client(db, current_user.id)
    await set_weekly_goal(db, me, body.goal)
    return goal_schema(await user_goal_status(db, me))


@router.get("/admin/clients/{client_id}/goal", response_model=GoalSchema)
async def get_client_goal(
    client_id: int,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> GoalSchema:
    return goal_schema(await user_goal_status(db, await _client(db, client_id)))


@router.put("/admin/clients/{client_id}/goal", response_model=GoalSchema)
async def put_client_goal(
    client_id: int,
    body: GoalUpdateRequest,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> GoalSchema:
    client = await _client(db, client_id)
    await set_weekly_goal(db, client, body.goal)
    return goal_schema(await user_goal_status(db, client))
