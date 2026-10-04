"""The exercise dictionary: bot/data/exercises.json (generated outside the bot, do not
edit by hand) plus exercises added in the gym (custom_exercises)."""
import json
from functools import lru_cache
from pathlib import Path

DICTIONARY_PATH = Path(__file__).parent / "data" / "exercises.json"


@lru_cache(maxsize=1)
def load_dictionary() -> dict:
    with DICTIONARY_PATH.open(encoding="utf-8") as f:
        return json.load(f)


def normalize(name: str) -> str:
    """Key for comparing names: case, "ё/е" and extra spaces do not matter."""
    return " ".join(name.replace("ё", "е").replace("Ё", "Е").lower().split())


def clean_name(name: str) -> str:
    """A name as stored: trimmed, single spaces."""
    return " ".join(name.split())


def find_in_dictionary(name: str) -> str | None:
    """The dictionary name that `name` equals or is a synonym of."""
    key = normalize(name)
    for item in load_dictionary()["exercises"]:
        if key == normalize(item["name"]) or any(key == normalize(s) for s in item["synonyms"]):
            return item["name"]
    return None
