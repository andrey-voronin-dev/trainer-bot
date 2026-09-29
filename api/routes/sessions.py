from datetime import datetime, date as dtdate, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.db.models import User, WorkoutSession
from bot.db.queries import (
    add_exercise,
    count_recent_sessions,
    create_finished_session,
    delete_exercise,
    delete_session,
    get_recent_sessions,
    update_exercise,
)
from api.auth import get_current_user
from api.deps import get_db_session
from api.schemas import (
    AddExerciseRequest,
    CreateSessionRequest,
    ExerciseEntrySchema,
    SessionsListResponse,
    UpdateExerciseRequest,
    UpdateSessionRequest,
    WorkoutSessionSchema,
)

router = APIRouter()


@router.get("/sessions", response_model=SessionsListResponse)
async def list_sessions(
    limit: int = 5,
    offset: int = 0,
    date: str | None = None,
    tz_offset: int = 0,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> SessionsListResponse:
    date_obj = dtdate.fromisoformat(date) if date else None
    sessions = await get_recent_sessions(
        db, current_user.id,
        limit=limit, offset=offset,
        date_local=date_obj, tz_offset_min=tz_offset,
    )
    has_more = False if date_obj else await count_recent_sessions(db, current_user.id, offset=offset + limit)
    return SessionsListResponse(
        sessions=[WorkoutSessionSchema.model_validate(s) for s in sessions],
        has_more=has_more,
    )


@router.post("/sessions", response_model=WorkoutSessionSchema, status_code=201)
async def new_session(
    body: CreateSessionRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> WorkoutSessionSchema:
    finished_at = datetime.utcnow()
    started_at = finished_at - timedelta(minutes=body.duration_min or 0)
    ws = await create_finished_session(
        db, current_user.id, body.notes, started_at, finished_at,
        [ex.model_dump() for ex in body.exercises],
    )
    return WorkoutSessionSchema.model_validate(ws)


@router.post("/sessions/{session_id}/exercises", response_model=ExerciseEntrySchema)
async def append_exercise(
    session_id: int,
    body: AddExerciseRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> ExerciseEntrySchema:
    ws = await db.get(WorkoutSession, session_id)
    if ws is None or ws.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Session not found")
    entry = await add_exercise(
        db,
        session_id=session_id,
        name=body.name,
        sets=body.sets,
        reps=body.reps,
        weight_kg=body.weight_kg,
        order=body.order,
    )
    return ExerciseEntrySchema.model_validate(entry)


@router.patch("/sessions/{session_id}", response_model=WorkoutSessionSchema)
async def patch_session(
    session_id: int,
    body: UpdateSessionRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> WorkoutSessionSchema:
    result = await db.execute(
        select(WorkoutSession)
        .where(WorkoutSession.id == session_id, WorkoutSession.user_id == current_user.id)
        .options(selectinload(WorkoutSession.exercises))
    )
    ws = result.scalar_one_or_none()
    if ws is None:
        raise HTTPException(status_code=404, detail="Session not found")

    fields = body.model_fields_set
    if "notes" in fields:
        ws.notes = body.notes
    if body.started_at is not None:
        ws.started_at = body.started_at.replace(tzinfo=None)
    if body.finished_at is not None:
        ws.finished_at = body.finished_at.replace(tzinfo=None)
    elif body.duration_min is not None:
        # Backdate started_at so that subsequent POST /finish (which sets
        # finished_at = now) yields a session of the requested length.
        ws.started_at = datetime.utcnow() - timedelta(minutes=body.duration_min)
    return WorkoutSessionSchema.model_validate(ws)


@router.put("/sessions/{session_id}/exercises/{exercise_id}", response_model=ExerciseEntrySchema)
async def patch_exercise(
    session_id: int,
    exercise_id: int,
    body: UpdateExerciseRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> ExerciseEntrySchema:
    try:
        entry = await update_exercise(
            db, exercise_id, session_id, current_user.id,
            body.name, body.sets, body.reps, body.weight_kg,
        )
        return ExerciseEntrySchema.model_validate(entry)
    except ValueError:
        raise HTTPException(status_code=404, detail="Exercise not found")


@router.delete("/sessions/{session_id}/exercises/{exercise_id}")
async def remove_exercise(
    session_id: int,
    exercise_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    try:
        await delete_exercise(db, exercise_id, session_id, current_user.id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Exercise not found")


@router.delete("/sessions/{session_id}")
async def remove_session(
    session_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    try:
        await delete_session(db, session_id, current_user.id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Session not found")
