from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db.models import User
from bot.db.queries import delete_bodyweight_entry, get_bodyweight_series, log_bodyweight
from api.auth import get_current_user
from api.deps import get_db_session
from api.schemas import BodyWeightEntrySchema, LogBodyweightRequest

router = APIRouter()


@router.get("/bodyweight", response_model=list[BodyWeightEntrySchema])
async def get_bodyweight(
    limit: int = 60,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[BodyWeightEntrySchema]:
    entries = await get_bodyweight_series(db, current_user.id, limit=limit)
    return [BodyWeightEntrySchema.model_validate(e) for e in entries]


@router.post("/bodyweight", response_model=BodyWeightEntrySchema)
async def add_bodyweight(
    body: LogBodyweightRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> BodyWeightEntrySchema:
    entry = await log_bodyweight(db, current_user.id, body.weight_kg)
    return BodyWeightEntrySchema.model_validate(entry)


@router.delete("/bodyweight/{entry_id}", status_code=204)
async def remove_bodyweight(
    entry_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    try:
        await delete_bodyweight_entry(db, entry_id, current_user.id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Entry not found")
