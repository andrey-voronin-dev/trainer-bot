"""Workout in progress, logged set by set between sets. Anyone may log their own
workouts; other people's sessions are for the trainer (ADMIN_IDS) only."""
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user
from api.deps import get_db_session
from api.participants import is_trainer, resolve_participants
from api.schemas import (
    FinishLiveResponse,
    LastSets,
    LastTop,
    LiveExercise,
    LiveExerciseMarksRequest,
    LiveExerciseRequest,
    LiveResponse,
    LiveSessionSchema,
    LiveSet,
    LiveUser,
    NewSetRequest,
    PatchSetRequest,
    StartLiveRequest,
)
from bot.db import live
from bot.db.models import KIND_STRENGTH, User, WorkoutSession, WorkoutSet
from bot.db.queries import load_session
from bot.exercises import clean_name
from bot.timefmt import utc_iso

router = APIRouter()


def _conflict(error: live.LiveError) -> HTTPException:
    return HTTPException(status_code=409, detail={"message": error.message, **error.details})


async def _session_for(db: AsyncSession, session_id: int, user: User) -> WorkoutSession:
    ws = await load_session(db, session_id)
    if ws is None or (ws.user_id != user.id and not is_trainer(user)):
        raise HTTPException(status_code=404, detail="Session not found")
    return ws


async def _set_for(db: AsyncSession, set_id: int, user: User) -> WorkoutSet:
    workout_set = await db.get(WorkoutSet, set_id)
    owner = await db.get(WorkoutSession, workout_set.session_id) if workout_set else None
    if owner is None or (owner.user_id != user.id and not is_trainer(user)):
        raise HTTPException(status_code=404, detail="Set not found")
    return workout_set


async def _session_payload(db: AsyncSession, ws: WorkoutSession) -> LiveSessionSchema:
    person = await db.get(User, ws.user_id)
    sets = sorted(ws.sets, key=lambda s: (s.set_no, s.id or 0))
    exercises = []
    for se in sorted(ws.exercise_list, key=lambda e: (e.order, e.id or 0)):
        last = await live.last_sets(db, ws.user_id, se.exercise)
        exercises.append(LiveExercise(
            exercise=se.exercise, order=se.order, effort=se.effort, note=se.note,
            last=LastSets(**last) if last else None,
            sets=[LiveSet.model_validate(s) for s in sets if s.exercise == se.exercise],
        ))
    return LiveSessionSchema(
        session_id=ws.id,
        user=LiveUser(id=ws.user_id, first_name=person.first_name if person else ""),
        exercises=exercises,
    )


async def _live_payload(db: AsyncSession, sessions: list[WorkoutSession]) -> LiveResponse:
    return LiveResponse(
        joint_id=sessions[0].joint_id,
        started_at=utc_iso(min(ws.started_at for ws in sessions)),
        sessions=[await _session_payload(db, ws) for ws in sessions],
    )


@router.get("/live", response_model=LiveResponse | None)
async def get_live(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveResponse | None:
    group = await live.live_group(db, current_user.id)
    if not is_trainer(current_user):
        group = [ws for ws in group if ws.user_id == current_user.id]
    return await _live_payload(db, group) if group else None


@router.post("/live", response_model=LiveResponse, status_code=201)
async def start_live(
    body: StartLiveRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveResponse:
    participants = await resolve_participants(db, current_user, body.participants)
    running = await live.find_unfinished(db, participants, current_user.id)
    if running is not None:
        raise HTTPException(
            status_code=409, detail={"message": "A workout is already in progress", "session_id": running.id}
        )

    sources = await _sources(db, current_user, participants, body)
    sessions = await live.start_live(db, current_user.id, participants, sources)
    return await _live_payload(db, sessions)


async def _sources(
    db: AsyncSession, user: User, participants: list[int], body: StartLiveRequest
) -> dict[int, live.Source]:
    """Each participant's source. The trainer may start anyone from any plan or workout,
    a client only from their own (someone else's is 404, as if it did not exist)."""
    if body.sources is not None and body.source is not None:
        raise HTTPException(status_code=422, detail="use either sources or source")
    wanted: dict[int, tuple[str, int] | None] = {}
    if body.sources is not None:
        for entry in body.sources:
            if entry.user_id not in participants:
                raise HTTPException(status_code=422, detail=f"user {entry.user_id} is not a participant")
            if entry.user_id in wanted:
                raise HTTPException(status_code=422, detail=f"two sources for user {entry.user_id}")
            if entry.plan_id is not None and entry.session_id is not None:
                raise HTTPException(status_code=422, detail="a source is either plan_id or session_id")
            wanted[entry.user_id] = (
                ("plan", entry.plan_id) if entry.plan_id is not None
                else ("session", entry.session_id) if entry.session_id is not None
                else None
            )
    elif body.source is not None:
        source = body.source
        if (source.session_id is not None) == (source.template_id is not None):
            raise HTTPException(status_code=422, detail="source needs exactly one of session_id, template_id")
        shared = ("session", source.session_id) if source.session_id is not None else ("plan", source.template_id)
        wanted = {user_id: shared for user_id in participants}

    found: dict[tuple[str, int], live.Source] = {}
    for key in {key for key in wanted.values() if key is not None}:
        kind, source_id = key
        source = (
            await live.source_from_plan(db, source_id) if kind == "plan"
            else await live.source_from_session(db, source_id)
        )
        if source is None or (source.owner_id != user.id and not is_trainer(user)):
            raise HTTPException(status_code=404, detail="Source not found")
        found[key] = source
    return {user_id: found[key] for user_id, key in wanted.items() if key is not None}


@router.post("/live/sessions/{session_id}/exercises", response_model=LiveSessionSchema)
async def add_live_exercise(
    session_id: int,
    body: LiveExerciseRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveSessionSchema:
    ws = await _session_for(db, session_id, current_user)
    live.add_exercise(ws, clean_name(body.exercise))
    await db.flush()
    return await _session_payload(db, ws)


@router.put("/live/sessions/{session_id}/exercises", response_model=LiveSessionSchema)
async def reorder_live_exercises(
    session_id: int,
    names: list[str],
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveSessionSchema:
    ws = await _session_for(db, session_id, current_user)
    try:
        live.reorder_exercises(ws, names)
    except live.LiveError as e:
        raise _conflict(e)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    await db.flush()
    return await _session_payload(db, ws)


@router.delete("/live/sessions/{session_id}/exercises/{exercise}", response_model=LiveSessionSchema)
async def remove_live_exercise(
    session_id: int,
    exercise: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveSessionSchema:
    """The exercise and its recorded sets: the app asks before it calls this."""
    ws = await _session_for(db, session_id, current_user)
    try:
        live.remove_exercise(ws, exercise)
    except KeyError:
        raise HTTPException(status_code=404, detail="Exercise not in this workout")
    await db.flush()
    return await _session_payload(db, ws)


@router.patch("/live/sessions/{session_id}/exercises/{exercise}", response_model=LiveSessionSchema)
async def mark_live_exercise(
    session_id: int,
    exercise: str,
    body: LiveExerciseMarksRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveSessionSchema:
    ws = await _session_for(db, session_id, current_user)
    se = next((e for e in ws.exercise_list if e.exercise == exercise), None)
    if se is None:
        raise HTTPException(status_code=404, detail="Exercise not in this workout")
    for field in body.model_fields_set:
        setattr(se, field, getattr(body, field))
    await db.flush()
    return await _session_payload(db, ws)


@router.post("/live/sessions/{session_id}/sets", response_model=LiveSet, status_code=201)
async def record_set(
    session_id: int,
    body: NewSetRequest,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveSet:
    ws = await _session_for(db, session_id, current_user)
    if ws.kind != KIND_STRENGTH:
        raise HTTPException(status_code=409, detail={"message": "This workout is a note, it has no sets", "kind": ws.kind})
    values = {**body.model_dump(), "exercise": clean_name(body.exercise)}
    try:
        saved, created = await live.record_set(db, ws, values)
    except live.LiveError as e:
        raise _conflict(e)
    if not created:
        response.status_code = 200  # the client repeated a request that already went through
    return LiveSet.model_validate(saved)


@router.patch("/live/sets/{set_id}", response_model=LiveSet)
async def edit_set(
    set_id: int,
    body: PatchSetRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LiveSet:
    workout_set = await _set_for(db, set_id, current_user)
    for field in body.model_fields_set:
        value = getattr(body, field)
        if value is None and field not in ("side", "rpe", "effort", "note"):
            raise HTTPException(status_code=422, detail=f"{field} cannot be null")
        setattr(workout_set, field, value)
    await db.flush()
    return LiveSet.model_validate(workout_set)


@router.delete("/live/sets/{set_id}", status_code=204)
async def delete_set(
    set_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    workout_set = await _set_for(db, set_id, current_user)
    await db.delete(workout_set)


@router.get("/live/last", response_model=LastSets | None)
async def get_last_sets(
    exercise: str = Query(min_length=1),
    user_id: int | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> LastSets | None:
    person = user_id if user_id is not None else current_user.id
    if person != current_user.id and not is_trainer(current_user):
        raise HTTPException(status_code=403, detail="Only the trainer can see other people")
    last = await live.last_sets(db, person, clean_name(exercise))
    return LastSets(**last) if last else None


@router.get("/live/last-all", response_model=list[LastTop])
async def get_last_tops(
    user_id: int | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[LastTop]:
    """«прошлый раз …» for every exercise at once: the window of exercises and the plan show it."""
    person = user_id if user_id is not None else current_user.id
    if person != current_user.id and not is_trainer(current_user):
        raise HTTPException(status_code=403, detail="Only the trainer can see other people")
    return [LastTop(**top) for top in await live.last_tops(db, person)]


@router.delete("/live", status_code=204)
async def delete_live(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    """The workout in progress goes away unfinished: the trainer's for every participant,
    a client's only their own part. Finished workouts are not touched."""
    group = await live.live_group(db, current_user.id)
    if not is_trainer(current_user):
        group = [ws for ws in group if ws.user_id == current_user.id]
    if not group:
        raise HTTPException(status_code=404, detail="No workout in progress")
    await live.delete_unfinished(db, group)


@router.post("/live/finish", response_model=FinishLiveResponse)
async def finish_live(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> FinishLiveResponse:
    group = await live.live_group(db, current_user.id)
    if not is_trainer(current_user):
        group = [ws for ws in group if ws.user_id == current_user.id]
    if not group:
        raise HTTPException(status_code=404, detail="No workout in progress")
    finished, deleted = await live.finish(db, group)
    return FinishLiveResponse(finished=finished, deleted=deleted)
