"""Spec 1, "Словарь упражнений": bot/data/exercises.json (generated outside the bot)
plus custom_exercises; names compare without case and ё/е."""
from bot.exercises import find_in_dictionary, load_dictionary, normalize
from conftest import tma_auth

ANNA = tma_auth(11, "Анна")


def test_dictionary_file_is_consistent():
    data = load_dictionary()

    assert (data["format"], data["version"]) == ("trena-exercises", 1)
    assert all(item["group"] in data["groups"] for item in data["exercises"])
    names = [normalize(item["name"]) for item in data["exercises"]]
    assert len(names) == len(set(names))


def test_names_match_by_synonym_case_and_yo():
    assert normalize("  Жим   ЛЁЖА ") == "жим лежа"
    assert find_in_dictionary("ПРИСЕДАНИЯ") == "Присед"
    assert find_in_dictionary("squat") == "Присед"
    assert find_in_dictionary("подъем на носки") == "Подъём на носки"
    assert find_in_dictionary("Тяга санок") is None


async def test_dictionary_with_custom_exercises(api):
    dictionary = load_dictionary()

    added = await api.post("/api/exercises/custom", json={"name": "  Тяга   санок ", "group": "ноги"}, headers=ANNA)
    body = (await api.get("/api/exercises", headers=ANNA)).json()

    assert added.status_code == 201
    assert added.json() == {"name": "Тяга санок", "group": "ноги", "synonyms": [], "custom": True}
    assert (body["format"], body["version"], body["groups"]) == ("trena-exercises", 1, dictionary["groups"])
    assert len(body["exercises"]) == len(dictionary["exercises"]) + 1
    assert body["exercises"][0] == {**dictionary["exercises"][0], "custom": False}
    assert body["exercises"][-1]["custom"] is True


async def test_custom_exercise_is_checked(api):
    await api.post("/api/exercises/custom", json={"name": "Тяга санок", "group": "ноги"}, headers=ANNA)

    from_dictionary = await api.post("/api/exercises/custom", json={"name": "приседания", "group": "ноги"}, headers=ANNA)
    duplicate = await api.post("/api/exercises/custom", json={"name": "ТЯГА САНОК", "group": "спина"}, headers=ANNA)
    bad_group = await api.post("/api/exercises/custom", json={"name": "Что-то", "group": "кардио"}, headers=ANNA)

    assert (from_dictionary.status_code, from_dictionary.json()["detail"]["name"]) == (409, "Присед")
    assert (duplicate.status_code, duplicate.json()["detail"]["name"]) == (409, "Тяга санок")
    assert bad_group.status_code == 422
