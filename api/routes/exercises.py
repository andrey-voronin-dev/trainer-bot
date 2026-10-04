from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user
from api.deps import get_db_session
from api.schemas import CustomExerciseRequest, DictionaryExercise, ExerciseDictionaryResponse
from bot.db.models import CustomExercise, User
from bot.exercises import clean_name, find_in_dictionary, load_dictionary, normalize

router = APIRouter()


@router.get("/exercises", response_model=ExerciseDictionaryResponse)
async def get_exercises(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> ExerciseDictionaryResponse:
    dictionary = load_dictionary()
    custom = (await db.execute(select(CustomExercise).order_by(CustomExercise.name))).scalars().all()
    return ExerciseDictionaryResponse(
        format=dictionary["format"],
        version=dictionary["version"],
        groups=dictionary["groups"],
        exercises=[DictionaryExercise(**item) for item in dictionary["exercises"]]
        + [DictionaryExercise(name=c.name, group=c.muscle, custom=True) for c in custom],
    )


@router.post("/exercises/custom", response_model=DictionaryExercise, status_code=201)
async def add_custom_exercise(
    body: CustomExerciseRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> DictionaryExercise:
    groups = load_dictionary()["groups"]
    if body.group not in groups:
        raise HTTPException(status_code=422, detail=f"group must be one of: {', '.join(groups)}")
    name = clean_name(body.name)
    existing = find_in_dictionary(name)
    if existing is None:
        customs = (await db.execute(select(CustomExercise.name))).scalars().all()
        existing = next((c for c in customs if normalize(c) == normalize(name)), None)
    if existing is not None:
        raise HTTPException(status_code=409, detail={"message": "Exercise already exists", "name": existing})
    db.add(CustomExercise(name=name, muscle=body.group, created_by=current_user.id))
    await db.flush()
    return DictionaryExercise(name=name, group=body.group, custom=True)
