from datetime import datetime, timedelta, timezone

# Moscow has been UTC+3 all year round since 2014 (no DST). A fixed offset keeps us
# independent of the tz database, which slim Docker images may not ship.
MSK = timezone(timedelta(hours=3))

_MONTHS_GENITIVE = (
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
)


def to_msk(dt_utc: datetime) -> datetime:
    """Naive UTC datetime from the DB -> naive Moscow time, for display only."""
    return dt_utc.replace(tzinfo=timezone.utc).astimezone(MSK).replace(tzinfo=None)


def format_date_msk(dt_utc: datetime) -> str:
    """Naive UTC datetime from the DB -> '02.03.2026' (Moscow date)."""
    return f"{to_msk(dt_utc):%d.%m.%Y}"


def format_slot_msk(slot_utc: datetime) -> str:
    """Naive UTC datetime from the DB -> '30 сентября 2026, 18:00 МСК'."""
    msk = to_msk(slot_utc)
    return f"{msk.day} {_MONTHS_GENITIVE[msk.month - 1]} {msk.year}, {msk:%H:%M} МСК"
