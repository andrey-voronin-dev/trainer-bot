from datetime import date as dtdate

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db import live
from bot.db.models import User
from bot.db.queries import count_recent_sessions, delete_session, get_recent_sessions, load_session, sessions_between
from api.auth import get_current_user
from api.deps import get_db_session
from api.participants import resolve_participants
from api.schemas import (
    NoteWorkoutRequest,
    SessionsListResponse,
    UpdateSessionRequest,
    WorkoutSessionSchema,
    session_schema,
)

router = APIRouter()

# Workouts are created and filled set by set through /api/live; sets of a finished
# workout are edited there too (PATCH/DELETE /api/live/sets/{id}).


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
        sessions=[session_schema(s) for s in sessions],
        has_more=has_more,
    )


MAX_RANGE_DAYS = 62  # a month view with the days of its first and last weeks


@router.get("/sessions/range", response_model=list[WorkoutSessionSchema])
async def list_sessions_range(
    start: dtdate,
    end: dtdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[WorkoutSessionSchema]:
    """Finished workouts on Moscow days start..end inclusive, oldest first: the home calendar."""
    if end < start or (end - start).days >= MAX_RANGE_DAYS:
        raise HTTPException(status_code=422, detail=f"start..end must be 1 to {MAX_RANGE_DAYS} days")
    return [session_schema(ws) for ws in await sessions_between(db, current_user.id, start, end)]


@router.post("/sessions/note", response_model=list[WorkoutSessionSchema], status_code=201)
async def record_note_workout(
    body: NoteWorkoutRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[WorkoutSessionSchema]:
    """Boxing or another workout as text: saved finished, one per participant."""
    notes = body.notes.strip()
    if not notes:
        raise HTTPException(status_code=422, detail="notes must not be blank")
    participants = await resolve_participants(db, current_user, body.participants)
    created = await live.record_note_workout(db, current_user.id, participants, body.kind, notes)
    return [session_schema(ws) for ws in created]


@router.patch("/sessions/{session_id}", response_model=WorkoutSessionSchema)
async def patch_session(
    session_id: int,
    body: UpdateSessionRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> WorkoutSessionSchema:
    ws = await load_session(db, session_id)
    if ws is None or ws.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Session not found")

    if "notes" in body.model_fields_set:
        ws.notes = body.notes
    if body.started_at is not None:
        ws.started_at = body.started_at.replace(tzinfo=None)
    if body.finished_at is not None:
        ws.finished_at = body.finished_at.replace(tzinfo=None)
    return session_schema(ws)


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
