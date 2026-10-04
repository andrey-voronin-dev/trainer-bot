from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class SetRunSchema(BaseModel):
    """A run of identical consecutive sets shown as "sets × reps × weight" (the current
    Mini App's view of a workout); id is the run's first set."""

    id: int
    name: str
    sets: int
    reps: int
    weight_kg: float
    order: int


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
    client_uid: str


class WorkoutSessionSchema(BaseModel):
    id: int
    user_id: int
    started_at: datetime
    finished_at: datetime | None
    notes: str | None
    # "sets × reps × weight" entries derived from the sets, for the current Mini App
    exercises: list[SetRunSchema] = []
    sets: list[WorkoutSetSchema] = []  # in workout order


def session_schema(ws) -> WorkoutSessionSchema:
    """A WorkoutSession loaded with sets and exercise_list (see queries.load_session)."""
    from bot.db.queries import ordered_sets, run_entries

    return WorkoutSessionSchema(
        id=ws.id, user_id=ws.user_id, started_at=ws.started_at, finished_at=ws.finished_at, notes=ws.notes,
        exercises=[SetRunSchema(**entry) for entry in run_entries(ws)],
        sets=[WorkoutSetSchema.model_validate(s) for s in ordered_sets(ws)],
    )


class BodyWeightEntrySchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    weight_kg: float
    logged_at: datetime


# --- Request bodies ---

class NewSessionExercise(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    sets: int = Field(ge=1, le=100)
    reps: int = Field(ge=1, le=1000)
    weight_kg: float = Field(ge=0, le=1000)


class CreateSessionRequest(BaseModel):
    """A whole finished workout; it is saved in one transaction."""
    notes: str | None = Field(default=None, max_length=512)
    duration_min: int | None = Field(default=None, ge=1, le=1440)
    exercises: list[NewSessionExercise] = Field(default=[], max_length=100)


class AddExerciseRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    sets: int = Field(ge=1, le=100)
    reps: int = Field(ge=1, le=1000)
    weight_kg: float = Field(ge=0, le=1000)
    order: int = 0


class UpdateSessionRequest(BaseModel):
    notes: str | None = Field(default=None, max_length=512)
    duration_min: int | None = Field(default=None, ge=1, le=1440)
    started_at: datetime | None = Field(default=None)
    finished_at: datetime | None = Field(default=None)


class UpdateExerciseRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    sets: int = Field(ge=1, le=100)
    reps: int = Field(ge=1, le=1000)
    weight_kg: float = Field(ge=0, le=1000)


class LogBodyweightRequest(BaseModel):
    weight_kg: float = Field(gt=0, le=500)


# --- Composite responses ---

class SessionsListResponse(BaseModel):
    sessions: list[WorkoutSessionSchema]
    has_more: bool


class ExercisePRSchema(BaseModel):
    name: str
    max_weight: float


class ExerciseProgressPoint(BaseModel):
    date: datetime
    max_weight: float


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


class UpdateFavoritesRequest(BaseModel):
    exercises: list[str]


# --- Admin schemas ---

class AdminUserSchema(BaseModel):
    id: int
    first_name: str
    username: str | None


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
    template_id: int | None = None


class StartLiveRequest(BaseModel):
    participants: list[int] = []  # Telegram ids; empty = only me
    source: LiveSource | None = None  # previous session or template; None = empty list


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


class PatchSetRequest(BaseModel):
    set_no: int | None = Field(default=None, ge=1, le=1000)
    weight_kg: float | None = Field(default=None, ge=0, le=1000)
    per_side: bool | None = None
    reps: int | None = Field(default=None, ge=0, le=1000)
    side: Literal["R", "L"] | None = None
    warmup: bool | None = None
    rpe: float | None = Field(default=None, ge=0, le=10)


class LastSet(BaseModel):
    weight_kg: float
    per_side: bool
    reps: int
    side: str | None
    warmup: bool


class LastSets(BaseModel):
    date: str  # Moscow date of that session, YYYY-MM-DD
    sets: list[LastSet]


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
