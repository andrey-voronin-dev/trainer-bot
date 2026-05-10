from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user
from api.deps import get_db_session
from api.schemas import CreateTemplateRequest, WorkoutTemplateSchema
from bot.db.models import User
from bot.db.queries import create_template, delete_template, get_user_templates, update_template

router = APIRouter()


@router.get("/templates", response_model=list[WorkoutTemplateSchema])
async def list_templates(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[WorkoutTemplateSchema]:
    templates = await get_user_templates(db, current_user.id)
    return [WorkoutTemplateSchema.model_validate(t) for t in templates]


@router.post("/templates", response_model=WorkoutTemplateSchema, status_code=201)
async def new_template(
    body: CreateTemplateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> WorkoutTemplateSchema:
    exercises = [ex.model_dump() for ex in body.exercises]
    tmpl = await create_template(db, current_user.id, body.name, exercises)
    return WorkoutTemplateSchema.model_validate(tmpl)


@router.put("/templates/{template_id}", response_model=WorkoutTemplateSchema)
async def edit_template(
    template_id: int,
    body: CreateTemplateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> WorkoutTemplateSchema:
    try:
        exercises = [ex.model_dump() for ex in body.exercises]
        tmpl = await update_template(db, template_id, current_user.id, body.name, exercises)
        return WorkoutTemplateSchema.model_validate(tmpl)
    except ValueError:
        raise HTTPException(status_code=404, detail="Template not found")


@router.delete("/templates/{template_id}", status_code=204)
async def remove_template(
    template_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    try:
        await delete_template(db, template_id, current_user.id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Template not found")
