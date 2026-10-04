"""Who may be logged by whom: anyone logs themselves, the trainer (ADMIN_IDS) anyone."""
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from bot.config import settings
from bot.db.models import User


def is_trainer(user: User) -> bool:
    return user.id in settings.admin_id_set


async def resolve_participants(db: AsyncSession, current_user: User, requested: list[int]) -> list[int]:
    """The requested people without repeats (empty = only the current user); 403 if a
    non-trainer names someone else, 404 if a person is unknown."""
    participants = list(dict.fromkeys(requested)) or [current_user.id]
    if any(p != current_user.id for p in participants) and not is_trainer(current_user):
        raise HTTPException(status_code=403, detail="Only the trainer can log other people")
    for user_id in participants:
        if await db.get(User, user_id) is None:
            raise HTTPException(status_code=404, detail=f"User {user_id} not found")
    return participants
