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

from sqlalchemy import Column, Connection, MetaData, Table, inspect, text

log = logging.getLogger(__name__)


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

