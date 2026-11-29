"""Business hours check, so the widget can say "we'll email you back" outside working hours."""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def is_open(hours: dict | None, now: datetime | None = None) -> bool:
    """hours = {"tz": "America/New_York", "days": {"mon": ["09:00", "17:00"], ...}}; None = always open."""
    if not hours or not hours.get("days"):
        return True
    try:
        tz = ZoneInfo(hours.get("tz") or "UTC")
    except Exception:  # noqa: BLE001
        tz = ZoneInfo("UTC")
    now = (now or datetime.now(tz)).astimezone(tz)
    span = hours["days"].get(DAYS[now.weekday()])
    if not span or len(span) != 2:
        return False
    hhmm = now.strftime("%H:%M")
    return span[0] <= hhmm < span[1]
