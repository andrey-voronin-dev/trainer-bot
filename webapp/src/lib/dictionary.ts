import type { DictionaryExercise } from '../api/types'

/** Same key as the server (bot/exercises.py): case, "ё/е" and extra spaces do not matter. */
export function normalize(name: string): string {
  return name.replace(/ё/g, 'е').replace(/Ё/g, 'Е').toLowerCase().split(/\s+/).filter(Boolean).join(' ')
}

/** Exercises whose name or a synonym contains the query; names that start with it first. */
export function searchExercises(items: DictionaryExercise[], query: string): DictionaryExercise[] {
  const q = normalize(query)
  if (!q) return items
  const scored: { item: DictionaryExercise; score: number }[] = []
  items.forEach(item => {
    const name = normalize(item.name)
    const synonyms = item.synonyms.map(normalize)
    let score = -1
    if (name.startsWith(q)) score = 0
    else if (name.includes(q)) score = 1
    else if (synonyms.some(s => s.startsWith(q))) score = 2
    else if (synonyms.some(s => s.includes(q))) score = 3
    if (score >= 0) scored.push({ item, score })
  })
  return scored.sort((a, b) => a.score - b.score).map(s => s.item)
}

/** The dictionary entry this name equals or is a synonym of. */
export function findExact(items: DictionaryExercise[], name: string): DictionaryExercise | undefined {
  const key = normalize(name)
  return items.find(i => normalize(i.name) === key || i.synonyms.some(s => normalize(s) === key))
}
