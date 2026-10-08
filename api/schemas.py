from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from bot.db.models import MAX_WEEKLY_GOAL


class WorkoutSetSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    exercise: str
    set_no: int
    weight_kg: float  # as entered: per side when per_side
    per_side: bool
    reps: int
    side: str | None
    warmup: bool
    rpe: float | None
    effort: str | None = None
    note: str | None = None
    client_uid: str


class SessionExerciseSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    exercise: str
    order: int
    effort: str | None  # easy | fail_first | assisted
    note: str | None


class WorkoutSessionSchema(BaseModel):
    id: int
    user_id: int
    started_at: datetime
    finished_at: datetime | None
    notes: str | None
    kind: str = "strength"  # strength | boxing | other (a note workout without sets)
    exercises: list[SessionExerciseSchema] = []  # the session's exercise list, in order
    sets: list[WorkoutSetSchema] = []  # in workout order


def session_schema(ws) -> WorkoutSessionSchema:
    """A WorkoutSession loaded with sets and exercise_list (see queries.load_session)."""
    from bot.db.queries import ordered_sets

    return WorkoutSessionSchema(
        id=ws.id, user_id=ws.user_id, started_at=ws.started_at, finished_at=ws.finished_at, notes=ws.notes,
        kind=ws.kind,
        exercises=[SessionExerciseSchema.model_validate(se) for se in sorted(ws.exercise_list, key=lambda e: (e.order, e.id))],
        sets=[WorkoutSetSchema.model_validate(s) for s in ordered_sets(ws)],
    )


class BodyWeightEntrySchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    weight_kg: float
    logged_at: datetime


# --- Request bodies ---

class UpdateSessionRequest(BaseModel):
    notes: str | None = Field(default=None, max_length=512)
    started_at: datetime | None = Field(default=None)
    finished_at: datetime | None = Field(default=None)


class NoteWorkoutRequest(BaseModel):
    participants: list[int] = []  # Telegram ids; empty = only me
    kind: Literal["boxing", "other"]
    notes: str = Field(min_length=1, max_length=512)  # «Что делали»


class LogBodyweightRequest(BaseModel):
    weight_kg: float = Field(gt=0, le=500)


# --- Composite responses ---

class SessionsListResponse(BaseModel):
    sessions: list[WorkoutSessionSchema]
    has_more: bool


class ExercisePRSchema(BaseModel):
    name: str
    max_weight: float  # the heaviest working set, full weight
    reps: int = 0  # of that set
    last_done: str | None = None  # Moscow date the exercise was last done


class ExerciseProgressPoint(BaseModel):
    date: datetime
    max_weight: float
    max_reps: int = 0  # the most reps of a working set: progress of a bodyweight exercise


class ExerciseProgressResponse(BaseModel):
    exercise_name: str | None
    data: list[ExerciseProgressPoint]


# --- Booking schemas ---

class BookingSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    slot_time: datetime
    status: str
    created_at: datetime


class CreateBookingRequest(BaseModel):
    slot_time: datetime


class AvailabilityResponse(BaseModel):
    date: str
    booked_slots: list[str]
    working_hours_start: int
    working_hours_end: int


# --- Auth/me response ---

class MeResponse(BaseModel):
    id: int
    username: str | None
    first_name: str
    created_at: datetime
    is_admin: bool
    favorite_exercises: list[str] = []
    trainer_name: str | None = None  # whom bookings are with: «Запись к …», the letter under a day


class UpdateFavoritesRequest(BaseModel):
    exercises: list[str]


# --- Admin schemas ---

class GoalSchema(BaseModel):
    """The weekly goal and the streak (bot/db/goal.py)."""
    goal: int
    done: int  # training days this week so far
    streak: int  # weeks in a row that reached the goal
    best: int
    week_start: str  # YYYY-MM-DD, Monday in Moscow


class GoalUpdateRequest(BaseModel):
    goal: int = Field(ge=1, le=MAX_WEEKLY_GOAL)


class ClientLastWorkout(BaseModel):
    date: str  # Moscow date
    kind: str
    notes: str | None
    exercises: list[str]  # in their order; the app names the workout by their groups


class ClientOverviewSchema(BaseModel):
    """A client at a glance for the trainer (TR16, TR18); weight per bot/db/overview.py."""
    id: int
    first_name: str
    username: str | None
    weight_kg: float | None = None  # the last entry
    weight_date: str | None = None  # its Moscow date
    weight_avg7: float | None = None  # the mean of the last 7 days
    weight_week: float | None = None  # that mean against the one a week earlier
    last_workout: ClientLastWorkout | None = None
    goal: GoalSchema


class AdminUserSchema(BaseModel):
    id: int
    first_name: str
    username: str | None
    last_done: str | None = None  # Moscow date (YYYY-MM-DD) of the last finished workout, any kind


class AdminBookingSlot(BaseModel):
    booking_id: int
    slot_time: datetime
    user_id: int
    first_name: str
    username: str | None


class AdminCreateBookingRequest(BaseModel):
    user_id: int
    slot_time: datetime


class ClientProfileResponse(BaseModel):
    id: int
    username: str | None
    first_name: str
    created_at: datetime
    sessions_count: int
    last_session_at: datetime | None
    current_weight: float | None


# --- Period comparison schemas ---

class PeriodTopExercise(BaseModel):
    name: str
    max_weight: float


class PeriodStats(BaseModel):
    sessions_count: int
    total_volume: float
    top_exercises: list[PeriodTopExercise]
    avg_bodyweight: float | None


class PeriodCompareResponse(BaseModel):
    period1: PeriodStats
    period2: PeriodStats


# --- Template schemas ---

class TemplateExerciseIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    sets: int = Field(ge=1, le=100)
    reps: int = Field(ge=1, le=1000)
    weight_kg: float = Field(ge=0, le=1000)
    order: int = 0


class CreateTemplateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    exercises: list[TemplateExerciseIn]


class TemplateExerciseSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    sets: int
    reps: int
    weight_kg: float
    order: int


class WorkoutTemplateSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    name: str
    created_at: datetime
    exercises: list[TemplateExerciseSchema] = []


class WeekDayStats(BaseModel):
    weekday: int        # 0=Пн … 6=Вс
    duration_min: float
    sessions_count: int = 0


class WeekStatsResponse(BaseModel):
    days: list[WeekDayStats]          # всегда 7 элементов
    total_volume_week: float
    total_sessions_week: int
    week_start_iso: str               # YYYY-MM-DD понедельника недели


# --- Exercise dictionary ---

class DictionaryExercise(BaseModel):
    name: str
    group: str
    synonyms: list[str] = []
    custom: bool = False  # added in the gym (custom_exercises), not from exercises.json


class ExerciseDictionaryResponse(BaseModel):
    format: str
    version: int
    groups: list[str]
    exercises: list[DictionaryExercise]


class CustomExerciseRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    group: str


# --- Workout in progress (/live) ---

class LiveSource(BaseModel):
    session_id: int | None = None
    template_id: int | None = None  # a plan (plans are stored as templates)


class ParticipantSource(BaseModel):
    """What one participant starts from: a plan, a previous workout, or nothing (both null)."""
    user_id: int
    plan_id: int | None = None
    session_id: int | None = None


class StartLiveRequest(BaseModel):
    participants: list[int] = []  # Telegram ids; empty = only me
    # Each participant's own source; participants left out start with an empty list.
    sources: list[ParticipantSource] | None = None
    # Older form, one source for everyone; None = empty list. Not together with `sources`.
    source: LiveSource | None = None


class LiveExerciseRequest(BaseModel):
    exercise: str = Field(min_length=1, max_length=128)


class LiveExerciseMarksRequest(BaseModel):
    effort: Literal["easy", "fail_first", "assisted"] | None = None
    note: str | None = Field(default=None, max_length=512)


class NewSetRequest(BaseModel):
    client_uid: str = Field(min_length=1, max_length=36)
    exercise: str = Field(min_length=1, max_length=128)
    set_no: int = Field(ge=1, le=1000)
    weight_kg: float = Field(ge=0, le=1000)
    per_side: bool = False
    reps: int = Field(ge=0, le=1000)
    side: Literal["R", "L"] | None = None
    warmup: bool = False
    rpe: float | None = Field(default=None, ge=0, le=10)
    effort: Literal["easy", "fail_first", "assisted"] | None = None
    note: str | None = Field(default=None, max_length=512)


class PatchSetRequest(BaseModel):
    set_no: int | None = Field(default=None, ge=1, le=1000)
    weight_kg: float | None = Field(default=None, ge=0, le=1000)
    per_side: bool | None = None
    reps: int | None = Field(default=None, ge=0, le=1000)
    side: Literal["R", "L"] | None = None
    warmup: bool | None = None
    rpe: float | None = Field(default=None, ge=0, le=10)
    effort: Literal["easy", "fail_first", "assisted"] | None = None  # null clears it
    note: str | None = Field(default=None, max_length=512)  # null clears it


class LastSet(BaseModel):
    weight_kg: float
    per_side: bool
    reps: int
    side: str | None
    warmup: bool


class LastSets(BaseModel):
    date: str  # Moscow date of that session, YYYY-MM-DD
    sets: list[LastSet]


class LastTop(BaseModel):
    """The heaviest set of the last workout with this exercise (full weight, both sides)."""
    exercise: str
    date: str  # Moscow date, YYYY-MM-DD
    weight_kg: float
    reps: int


class LiveSet(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    set_no: int
    weight_kg: float
    per_side: bool
    reps: int
    side: str | None
    warmup: bool
    rpe: float | None
    effort: str | None = None
    note: str | None = None
    client_uid: str


class LiveExercise(BaseModel):
    exercise: str
    order: int
    effort: str | None
    note: str | None
    last: LastSets | None
    sets: list[LiveSet]


class LiveUser(BaseModel):
    id: int
    first_name: str


class LiveSessionSchema(BaseModel):
    session_id: int
    user: LiveUser
    exercises: list[LiveExercise]


class LiveResponse(BaseModel):
    joint_id: str | None
    started_at: str  # UTC, "…Z"
    sessions: list[LiveSessionSchema]


class FinishLiveResponse(BaseModel):
    finished: list[int]  # session ids
    deleted: list[int]  # sessions without a single set


# --- Export ---

class ExportRequest(BaseModel):
    days: int = Field(default=14, ge=1, le=3650)


class ExportResponse(BaseModel):
    filename: str
    sent_to: int


# --- Plans ---

PlanName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
PlanExercise = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]


class PlanRequest(BaseModel):
    name: PlanName
    exercises: list[PlanExercise] = Field(min_length=1, max_length=50)  # in order


class NewPlanRequest(PlanRequest):
    user_id: int | None = None  # whose plan; another person's only for the trainer


class PlanSchema(BaseModel):
    id: int
    user_id: int
    name: str
    created_at: datetime
    exercises: list[str]
    last_done: str | None  # Moscow date of the last finished strength workout by the plan
