from datetime import datetime
from io import BytesIO

import matplotlib

matplotlib.use("Agg")

import matplotlib.dates as mdates
import matplotlib.pyplot as plt

plt.rcParams["font.family"] = "DejaVu Sans"

from bot.db.models import BodyWeightEntry


def _fig_to_png(fig) -> bytes:
    buf = BytesIO()
    fig.savefig(buf, format="png", dpi=120, bbox_inches="tight")
    plt.close(fig)
    return buf.getvalue()


def _format_date_axis(ax, dates: list[datetime]) -> None:
    span_days = (max(dates) - min(dates)).days if len(dates) > 1 else 0
    if span_days > 60:
        ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %Y"))
    else:
        ax.xaxis.set_major_formatter(mdates.DateFormatter("%d.%m"))
    ax.xaxis.set_major_locator(mdates.AutoDateLocator(maxticks=8))


def render_bodyweight(entries: list[BodyWeightEntry]) -> bytes:
    dates = [e.logged_at for e in entries]
    weights = [e.weight_kg for e in entries]

    fig, ax = plt.subplots(figsize=(8, 4.5))
    ax.plot(dates, weights, marker="o", linewidth=2, color="#8b5cf6")
    ax.set_title("Динамика веса тела")
    ax.set_ylabel("кг")
    ax.grid(True, alpha=0.3)
    _format_date_axis(ax, dates)
    fig.autofmt_xdate()
    return _fig_to_png(fig)


def render_volume_per_session(rows: list[tuple[datetime, float]]) -> bytes:
    dates = [r[0] for r in rows]
    volumes = [r[1] for r in rows]

    fig, ax = plt.subplots(figsize=(8, 4.5))
    ax.bar(dates, volumes, width=0.6, color="#35d07f")
    ax.set_title("Тоннаж по тренировкам")
    ax.set_ylabel("кг (sets × reps × weight)")
    ax.grid(True, axis="y", alpha=0.3)
    _format_date_axis(ax, dates)
    fig.autofmt_xdate()
    return _fig_to_png(fig)


def render_exercise_progress(
    exercise_name: str, rows: list[tuple[datetime, float]]
) -> bytes:
    dates = [r[0] for r in rows]
    weights = [r[1] for r in rows]

    fig, ax = plt.subplots(figsize=(8, 4.5))
    ax.plot(dates, weights, marker="o", linewidth=2, color="#f36b21")
    ax.set_title(f"Прогресс: {exercise_name}")
    ax.set_ylabel("макс. вес, кг")
    ax.grid(True, alpha=0.3)
    _format_date_axis(ax, dates)
    fig.autofmt_xdate()
    return _fig_to_png(fig)
