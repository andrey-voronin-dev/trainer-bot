"""Brings an existing database up to the ORM models on startup.

`create_all()` creates missing tables but never changes existing ones, so a database
created by an older version lacks columns added to the models since. This module adds
such columns (and indexes on them) with ALTER TABLE ADD COLUMN.

SQLite can add a NOT NULL column only together with a constant default, and cannot
add PRIMARY KEY or UNIQUE columns. Columns like that are reported before anything
is changed: give the column a constant default in the model (e.g. `default=False`)
or migrate that table by hand.
"""
import logging
from datetime import datetime

from sqlalchemy import Column, Connection, MetaData, Table, insert, inspect, select, text

log = logging.getLogger(__name__)

SETS_MIGRATION_KEY = "sets_from_entries"


class SchemaUpgradeError(RuntimeError):
    pass


def _sql_literal(value: object) -> str | None:
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    return None


def _constant_default(column: Column) -> str | None:
    """SQL literal of the column's default if it is a constant, else None.
    Function defaults (func.now(), datetime.utcnow) are not constants."""
    if column.server_default is not None:
        arg = getattr(column.server_default, "arg", None)
        return _sql_literal(arg) if isinstance(arg, str) else None
    if column.default is not None and column.default.is_scalar:
        return _sql_literal(column.default.arg)
    return None


def _add_column_sql(conn: Connection, table: Table, column: Column) -> str | None:
    """ALTER TABLE statement for the column, or None if SQLite cannot add it this way."""
    if column.primary_key or column.unique:
        return None
    default = _constant_default(column)
    if not column.nullable and default is None:
        return None
    quote = conn.dialect.identifier_preparer.quote
    sql = f"ALTER TABLE {quote(table.name)} ADD COLUMN {quote(column.name)} {column.type.compile(dialect=conn.dialect)}"
    if not column.nullable:
        sql += " NOT NULL"
    if default is not None:
        sql += f" DEFAULT {default}"
    return sql


def upgrade_schema(conn: Connection, metadata: MetaData) -> list[str]:
    """Add model columns missing from existing tables. Returns the executed statements."""
    inspector = inspect(conn)
    existing_tables = set(inspector.get_table_names())

    missing: list[tuple[Table, Column]] = []
    for table in metadata.sorted_tables:
        if table.name in existing_tables:
            present = {c["name"] for c in inspector.get_columns(table.name)}
            missing += [(table, c) for c in table.columns if c.name not in present]

    statements, impossible = [], []
    for table, column in missing:
        sql = _add_column_sql(conn, table, column)
        if sql is None:
            impossible.append(f"{table.name}.{column.name}")
        else:
            statements.append(sql)
    # Checked before executing anything: SQLite commits DDL immediately, so a failure
    # halfway would leave the schema partly upgraded.
    if impossible:
        raise SchemaUpgradeError(
            "Cannot add column(s) to existing tables: " + ", ".join(impossible) + ". "
            "SQLite needs a constant default for a NOT NULL column and cannot add "
            "PRIMARY KEY/UNIQUE columns; add a default in the model or migrate by hand."
        )

    for sql in statements:
        log.info("Schema upgrade: %s", sql)
        conn.execute(text(sql))
    for table, column in missing:
        for index in table.indexes:
            if column.name in index.columns:
                index.create(conn, checkfirst=True)
    return statements


def migrate_entries_to_sets(conn: Connection) -> tuple[int, int] | None:
    """One-time data migration, marked in `meta`: every legacy exercise_entries row
    ("sets × reps × weight") becomes `sets` rows in workout_sets, plus one
    session_exercises row per exercise of the session. exercise_entries is kept as is.

    Entries of the same exercise in one session continue one set_no sequence.
    Returns (entries, sets) when it ran, None when it had already run."""
    from bot.db.models import ExerciseEntry, Meta, SessionExercise, WorkoutSession, WorkoutSet

    meta = Meta.__table__
    if conn.execute(select(meta.c.key).where(meta.c.key == SETS_MIGRATION_KEY)).first():
        return None

    entry, ws = ExerciseEntry.__table__, WorkoutSession.__table__
    entries = conn.execute(
        select(entry, ws.c.started_at)
        .join(ws, ws.c.id == entry.c.session_id)
        .order_by(entry.c.session_id, entry.c.order, entry.c.id)
    ).all()

    listed: set[tuple[int, str]] = set()
    next_set_no: dict[tuple[int, str], int] = {}
    exercise_rows, set_rows = [], []
    for e in entries:
        key = (e.session_id, e.name)
        if key not in listed:
            listed.add(key)
            exercise_rows.append({"session_id": e.session_id, "exercise": e.name, "order": e.order})
        stamp = e.started_at or datetime.utcnow()
        for n in range(1, e.sets + 1):
            next_set_no[key] = next_set_no.get(key, 0) + 1
            set_rows.append({
                "session_id": e.session_id, "exercise": e.name, "set_no": next_set_no[key],
                "weight_kg": e.weight_kg, "per_side": False, "reps": e.reps, "side": None,
                "warmup": False, "rpe": None, "client_uid": f"legacy-{e.id}-{n}",
                "created_at": stamp, "updated_at": stamp,
            })

    if exercise_rows:
        conn.execute(insert(SessionExercise.__table__), exercise_rows)
    if set_rows:
        conn.execute(insert(WorkoutSet.__table__), set_rows)
    conn.execute(insert(meta), {"key": SETS_MIGRATION_KEY, "value": f"{len(entries)} entries -> {len(set_rows)} sets"})
    log.info("Data migration: %d entries -> %d sets", len(entries), len(set_rows))
    return len(entries), len(set_rows)
