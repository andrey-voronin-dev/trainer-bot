from datetime import datetime, timedelta, timezone

# Moscow has been UTC+3 all year round since 2014 (no DST). A fixed offset keeps us
# independent of the tz database, which slim Docker images may not ship.
MSK = timezone(timedelta(hours=3))

_MONTHS_GENITIVE = (
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
)


def format_slot_msk(slot_utc: datetime) -> str:
    """Naive UTC datetime from the DB -> '30 сентября 2026, 18:00 МСК'."""
    msk = slot_utc.replace(tzinfo=timezone.utc).astimezone(MSK)
    return f"{msk.day} {_MONTHS_GENITIVE[msk.month - 1]} {msk.year}, {msk:%H:%M} МСК"
