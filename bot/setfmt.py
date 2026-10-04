"""Text form of an exercise's sets for chat messages: "12×10 ×5", "50×10, 55×8".

Consecutive identical sets collapse into "weight×reps ×count". A weight entered per
side is shown as "25/ст", a side as " П"/" Л", a warm-up set with the prefix "р ".
"""
from bot.db.models import WorkoutSet


def _number(value: float) -> str:
    return f"{value:g}"


def _one_set(s: WorkoutSet) -> str:
    weight = _number(s.weight_kg) + ("/ст" if s.per_side else "")
    text = f"{weight}×{s.reps}"
    if s.side:
        text += " П" if s.side == "R" else " Л"
    return ("р " if s.warmup else "") + text


def format_sets(sets: list[WorkoutSet]) -> str:
    groups: list[list[str]] = []
    for s in sets:
        text = _one_set(s)
        if groups and groups[-1][0] == text:
            groups[-1].append(text)
        else:
            groups.append([text])
    return ", ".join(g[0] + (f" ×{len(g)}" if len(g) > 1 else "") for g in groups)
