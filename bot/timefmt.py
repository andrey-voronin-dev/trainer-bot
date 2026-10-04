from datetime import date, datetime, timedelta, timezone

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


def moscow_date(dt_utc: datetime) -> date:
    """Calendar date in Moscow of a naive UTC datetime: 21:30 UTC is already the next day."""
    return to_msk(dt_utc).date()


def moscow_today() -> date:
    return moscow_date(datetime.utcnow())


def moscow_days_to_utc(first: date, last: date) -> tuple[datetime, datetime]:
    """Naive UTC [start, end) covering Moscow calendar days first..last inclusive."""
    start = datetime.combine(first, datetime.min.time(), MSK)
    end = datetime.combine(last + timedelta(days=1), datetime.min.time(), MSK)
    return (start.astimezone(timezone.utc).replace(tzinfo=None), end.astimezone(timezone.utc).replace(tzinfo=None))


def utc_iso(dt_utc: datetime | None) -> str | None:
    """Naive UTC datetime -> '2026-10-04T18:00:00Z' (None stays None)."""
    return None if dt_utc is None else f"{dt_utc:%Y-%m-%dT%H:%M:%S}Z"


def format_date_msk(dt_utc: datetime) -> str:
    """Naive UTC datetime from the DB -> '02.03.2026' (Moscow date)."""
    return f"{to_msk(dt_utc):%d.%m.%Y}"


def format_slot_msk(slot_utc: datetime) -> str:
    """Naive UTC datetime from the DB -> '30 сентября 2026, 18:00 МСК'."""
    msk = to_msk(slot_utc)
    return f"{msk.day} {_MONTHS_GENITIVE[msk.month - 1]} {msk.year}, {msk:%H:%M} МСК"
