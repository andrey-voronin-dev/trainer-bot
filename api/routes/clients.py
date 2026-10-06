"""The trainer's clients at a glance (TR16) and one client's card (TR18)."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_db_session
from api.routes.admin import require_admin
from api.routes.goal import goal_schema
from api.schemas import ClientLastWorkout, ClientOverviewSchema
from bot.config import settings
from bot.db.models import User
from bot.db.overview import ClientOverview, clients_overview
from bot.timefmt import moscow_date

router = APIRouter()


def overview_schema(c: ClientOverview) -> ClientOverviewSchema:
    last = c.last_workout
    return ClientOverviewSchema(
        id=c.user.id,
        first_name=c.user.first_name,
        username=c.user.username,
        weight_kg=c.weight.kg if c.weight else None,
        weight_date=c.weight.day.isoformat() if c.weight else None,
        weight_avg7=c.weight.avg7 if c.weight else None,
        weight_week=c.weight.week_change if c.weight else None,
        last_workout=ClientLastWorkout(
            date=moscow_date(last.started_at).isoformat(),
            kind=last.kind,
            notes=last.notes,
            exercises=[e.exercise for e in last.exercise_list],
        ) if last else None,
        goal=goal_schema(c.goal),
    )


@router.get("/admin/clients", response_model=list[ClientOverviewSchema])
async def list_clients(
    trainer: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> list[ClientOverviewSchema]:
    return [overview_schema(c) for c in await clients_overview(db, exclude=settings.admin_id_set | {trainer.id})]


@router.get("/admin/clients/{client_id}/overview", response_model=ClientOverviewSchema)
async def get_client(
    client_id: int,
    trainer: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> ClientOverviewSchema:
    for c in await clients_overview(db, exclude={trainer.id}):
        if c.user.id == client_id:
            return overview_schema(c)
    raise HTTPException(status_code=404, detail="User not found")
