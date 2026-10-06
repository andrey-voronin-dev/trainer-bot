import type { ExerciseDictionary, WorkoutKind, WorkoutSession, WorkoutSet } from '../api/types'
import { plural } from './plural'
import { exercisesWithSets, formatNumber } from './sets'
import { utc } from './time'

export const KIND_NAMES: Record<WorkoutKind, string> = { strength: 'Силовая', boxing: 'Бокс', other: 'Другое' }
export const KIND_COLORS: Record<WorkoutKind, string> = {
  strength: 'var(--kind-strength)', boxing: 'var(--kind-boxing)', other: 'var(--kind-other)',
}

export const kindOf = (s: WorkoutSession): WorkoutKind => s.kind ?? 'strength'

/** «Руки + пресс»: the groups of the exercises from the dictionary, in their order. */
export function nameByGroups(exercises: string[], dictionary: ExerciseDictionary | null): string {
  const groups: string[] = []
  for (const name of exercises) {
    const group = dictionary?.exercises.find(d => d.name === name)?.group
    if (group && !groups.includes(group)) groups.push(group)
  }
  const text = groups.join(' + ')
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

export function durationMin(s: WorkoutSession): number {
  return s.finished_at ? Math.max(0, Math.round((utc(s.finished_at).getTime() - utc(s.started_at).getTime()) / 60_000)) : 0
}

/** «1:20». */
export const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`

/** Sets as people count them: warm-ups aside, a right and a left are one set. */
const counted = (sets: WorkoutSet[]) => sets.filter(x => !x.warmup && x.side !== 'L')

/** «Силовая · Ноги + пресс», «Бокс». */
export function workoutTitle(s: WorkoutSession, dictionary: ExerciseDictionary | null): string {
  const kind = kindOf(s)
  if (kind !== 'strength') return KIND_NAMES[kind]
  const groups = nameByGroups(exercisesWithSets(s).map(e => e.exercise), dictionary)
  return groups ? `${KIND_NAMES.strength} · ${groups}` : KIND_NAMES.strength
}

/** Under the title in the day's summary: «4 упражнения · 19 подходов · 1:20»; boxing and
 *  other — their text, without the time. */
export function workoutSummary(s: WorkoutSession): string {
  if (kindOf(s) !== 'strength') return s.notes ?? ''
  const exercises = exercisesWithSets(s).length
  const sets = counted(s.sets).length
  return [
    `${exercises} ${plural(exercises, ['упражнение', 'упражнения', 'упражнений'])}`,
    `${sets} ${plural(sets, ['подход', 'подхода', 'подходов'])}`,
    clock(durationMin(s)),
  ].join(' · ')
}

/** «100 × 6 ×5», «80 × 8, 85 × 6»: the working sets of an exercise, full weight, as text. */
export function setsText(sets: WorkoutSet[]): string {
  const working = sets.filter(x => !x.warmup)
  const groups: { text: string; n: number }[] = []
  for (const x of working.length ? working : sets) {
    const weight = x.per_side ? x.weight_kg * 2 : x.weight_kg
    const text = `${formatNumber(weight)} × ${x.reps}${x.side ? (x.side === 'R' ? ' п' : ' л') : ''}`
    const last = groups[groups.length - 1]
    if (last && last.text === text) last.n += 1
    else groups.push({ text, n: 1 })
  }
  return groups.map(g => g.text + (g.n > 1 ? ` ×${g.n}` : '')).join(', ')
}

/** The workout in its sheet: «02.10 · 1:20 · 19 подходов» and a line per exercise. */
export function workoutDetails(s: WorkoutSession, day: string): { meta: string; lines: { name: string; value: string }[] } {
  const date = `${day.slice(8, 10)}.${day.slice(5, 7)}`
  if (kindOf(s) !== 'strength') return { meta: date, lines: [{ name: s.notes ?? '', value: '' }] }
  const sets = counted(s.sets).length
  return {
    meta: [date, clock(durationMin(s)), `${sets} ${plural(sets, ['подход', 'подхода', 'подходов'])}`].join(' · '),
    lines: exercisesWithSets(s).map(e => ({ name: e.exercise, value: setsText(e.sets) })),
  }
}

/** How long the bar under a day is: strength by its time (120 minutes fill it, never under
 *  a fifth), boxing and other always full. */
export function barWidth(s: WorkoutSession): number {
  if (kindOf(s) !== 'strength') return 100
  return Math.max(20, Math.min(100, Math.round(durationMin(s) / 120 * 100)))
}
