import datetime as dt

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db.models import User
from bot.db.queries import get_exercise_prs, get_exercise_progress, get_period_stats, get_week_stats
from api.auth import get_current_user
from api.deps import get_db_session
from api.schemas import (
    ExercisePRSchema,
    ExerciseProgressPoint,
    ExerciseProgressResponse,
    PeriodCompareResponse,
    PeriodStats,
    PeriodTopExercise,
    WeekDayStats,
    WeekStatsResponse,
)

router = APIRouter()


@router.get("/stats/prs", response_model=list[ExercisePRSchema])
async def get_prs(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> list[ExercisePRSchema]:
    prs = await get_exercise_prs(db, current_user.id)
    return [ExercisePRSchema(**pr) for pr in prs]



@router.get("/stats/compare", response_model=PeriodCompareResponse)
async def compare_periods(
    p1_start: dt.date = Query(...),
    p1_end: dt.date = Query(...),
    p2_start: dt.date = Query(...),
    p2_end: dt.date = Query(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> PeriodCompareResponse:
    s1 = await get_period_stats(db, current_user.id, p1_start, p1_end)
    s2 = await get_period_stats(db, current_user.id, p2_start, p2_end)

    def to_schema(d: dict) -> PeriodStats:
        return PeriodStats(
            sessions_count=d["sessions_count"],
            total_volume=d["total_volume"],
            top_exercises=[PeriodTopExercise(**e) for e in d["top_exercises"]],
            avg_bodyweight=d["avg_bodyweight"],
        )

    return PeriodCompareResponse(period1=to_schema(s1), period2=to_schema(s2))


@router.get("/stats/week", response_model=WeekStatsResponse)
async def get_week_stats_route(
    week_offset: int = Query(0, ge=-52, le=0),
    tz_offset: int = Query(0, ge=-720, le=840),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> WeekStatsResponse:
    data = await get_week_stats(db, current_user.id, week_offset, tz_offset)
    return WeekStatsResponse(
        days=[WeekDayStats(**d) for d in data["days"]],
        total_volume_week=data["total_volume_week"],
        total_sessions_week=data["total_sessions_week"],
        week_start_iso=data["week_start_iso"],
    )


@router.get("/stats/exercise/{name}", response_model=ExerciseProgressResponse)
async def get_exercise_progress_route(
    name: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> ExerciseProgressResponse:
    resolved_name, data = await get_exercise_progress(db, current_user.id, name, with_reps=True)
    return ExerciseProgressResponse(
        exercise_name=resolved_name,
        data=[ExerciseProgressPoint(date=dt, max_weight=w, max_reps=r) for dt, w, r in data],
    )
