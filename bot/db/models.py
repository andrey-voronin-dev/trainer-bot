from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    username: Mapped[str | None] = mapped_column(String(64), nullable=True)
    first_name: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    favorite_exercises: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)

    sessions: Mapped[list["WorkoutSession"]] = relationship(back_populates="user")
    bodyweight_entries: Mapped[list["BodyWeightEntry"]] = relationship(back_populates="user")
    bookings: Mapped[list["Booking"]] = relationship(back_populates="user")
    templates: Mapped[list["WorkoutTemplate"]] = relationship(back_populates="user")


class WorkoutSession(Base):
    __tablename__ = "workout_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"), index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)  # NULL = in progress
    notes: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # Shared by the sessions of people training together; NULL for a one-person workout.
    joint_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    # Who logged it (the trainer when logging for a client); NULL for old sessions.
    created_by: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

    user: Mapped["User"] = relationship(back_populates="sessions")
    sets: Mapped[list["WorkoutSet"]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="[WorkoutSet.set_no, WorkoutSet.id]"
    )
    exercise_list: Mapped[list["SessionExercise"]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="SessionExercise.order"
    )
    legacy_entries: Mapped[list["ExerciseEntry"]] = relationship(
        back_populates="session", cascade="all, delete-orphan"
    )


class WorkoutSet(Base):
    """One row per set. Values are stored as entered: weight_kg is per side when per_side."""

    __tablename__ = "workout_sets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(Integer, ForeignKey("workout_sessions.id"), index=True)
    exercise: Mapped[str] = mapped_column(String(128))
    set_no: Mapped[int] = mapped_column(Integer)  # within the exercise in this session, from 1; R and L share it
    weight_kg: Mapped[float] = mapped_column(Float)  # 0 = body weight
    per_side: Mapped[bool] = mapped_column(Boolean, default=False)
    reps: Mapped[int] = mapped_column(Integer)
    side: Mapped[str | None] = mapped_column(String(1), nullable=True)  # "R" | "L" | None
    warmup: Mapped[bool] = mapped_column(Boolean, default=False)
    rpe: Mapped[float | None] = mapped_column(Float, nullable=True)  # only when stated explicitly
    client_uid: Mapped[str] = mapped_column(String(36), unique=True)  # idempotency key from the client
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    session: Mapped["WorkoutSession"] = relationship(back_populates="sets")


class SessionExercise(Base):
    """The exercise list of a session (planned and done) with per-exercise marks."""

    __tablename__ = "session_exercises"
    __table_args__ = (UniqueConstraint("session_id", "exercise"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(Integer, ForeignKey("workout_sessions.id"), index=True)
    exercise: Mapped[str] = mapped_column(String(128))
    order: Mapped[int] = mapped_column(Integer)
    effort: Mapped[str | None] = mapped_column(String(16), nullable=True)  # easy | fail_first | assisted
    note: Mapped[str | None] = mapped_column(String(512), nullable=True)

    session: Mapped["WorkoutSession"] = relationship(back_populates="exercise_list")


class CustomExercise(Base):
    """Exercises added in the gym that are missing from bot/data/exercises.json."""

    __tablename__ = "custom_exercises"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(128), unique=True)
    muscle: Mapped[str] = mapped_column(String(64))  # one of the dictionary's groups
    created_by: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class Meta(Base):
    """Key-value marks, e.g. one-time data migrations that already ran."""

    __tablename__ = "meta"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text, default="")


class ExerciseEntry(Base):
    """Legacy "sets × reps × weight" rows. Read once by the sets migration; never written."""

    __tablename__ = "exercise_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(Integer, ForeignKey("workout_sessions.id"), index=True)
    name: Mapped[str] = mapped_column(String(128))
    sets: Mapped[int] = mapped_column(Integer)
    reps: Mapped[int] = mapped_column(Integer)
    weight_kg: Mapped[float] = mapped_column(Float)
    order: Mapped[int] = mapped_column(Integer, default=0)

    session: Mapped["WorkoutSession"] = relationship(back_populates="legacy_entries")


class BodyWeightEntry(Base):
    __tablename__ = "bodyweight_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"), index=True)
    weight_kg: Mapped[float] = mapped_column(Float)
    logged_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    user: Mapped["User"] = relationship(back_populates="bodyweight_entries")


class Booking(Base):
    __tablename__ = "bookings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"), index=True)
    slot_time: Mapped[datetime] = mapped_column(DateTime, index=True)  # UTC, always on the hour
    status: Mapped[str] = mapped_column(String(16), default="active")  # "active" | "cancelled"
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    reminder_24h_sent: Mapped[bool] = mapped_column(Boolean, default=False)
    reminder_1h_sent: Mapped[bool] = mapped_column(Boolean, default=False)

    user: Mapped["User"] = relationship(back_populates="bookings")


class WorkoutTemplate(Base):
    __tablename__ = "workout_templates"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    user: Mapped["User"] = relationship(back_populates="templates")
    exercises: Mapped[list["TemplateExercise"]] = relationship(
        back_populates="template", cascade="all, delete-orphan", order_by="TemplateExercise.order"
    )


class FsmRecord(Base):
    """aiogram FSM state and data of one chat, so a dialog survives a bot restart."""

    __tablename__ = "fsm_states"

    key: Mapped[str] = mapped_column(String(255), primary_key=True)
    state: Mapped[str | None] = mapped_column(String(255), nullable=True)
    data: Mapped[str] = mapped_column(Text, default="{}")  # JSON


class TemplateExercise(Base):
    __tablename__ = "template_exercises"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    template_id: Mapped[int] = mapped_column(Integer, ForeignKey("workout_templates.id"), index=True)
    name: Mapped[str] = mapped_column(String(128))
    sets: Mapped[int] = mapped_column(Integer)
    reps: Mapped[int] = mapped_column(Integer)
    weight_kg: Mapped[float] = mapped_column(Float)
    order: Mapped[int] = mapped_column(Integer, default=0)

    template: Mapped["WorkoutTemplate"] = relationship(back_populates="exercises")
