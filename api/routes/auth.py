from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from bot.config import settings
from bot.db.models import User
from bot.db.queries import parse_favorites, trainer_name, update_user_favorites
from api.auth import get_current_user
from api.deps import get_db_session
from api.schemas import MeResponse, UpdateFavoritesRequest

router = APIRouter()


@router.get("/auth/me", response_model=MeResponse)
async def get_me(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> MeResponse:
    return MeResponse(
        id=current_user.id,
        username=current_user.username,
        first_name=current_user.first_name,
        created_at=current_user.created_at,
        is_admin=current_user.id in settings.admin_id_set,
        favorite_exercises=parse_favorites(current_user.favorite_exercises),
        trainer_name=await trainer_name(db),
    )


@router.put("/favorites", response_model=list[str])
async def set_favorites(
    body: UpdateFavoritesRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[str]:
    return await update_user_favorites(db, current_user.id, body.exercises)
