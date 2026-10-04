import type { WorkoutKind, WorkoutSession } from '../api/types'

/** Workouts recorded as a note: no sets, the text is in notes. */
export const NOTE_KIND_TITLES: Record<Exclude<WorkoutKind, 'strength'>, string> = {
  boxing: '🥊 Бокс',
  other: '📝 Другое',
}

export function isNoteWorkout(session: { kind?: WorkoutKind }): session is { kind: 'boxing' | 'other' } {
  return session.kind === 'boxing' || session.kind === 'other'
}

/** «🥊 Бокс — 3 раунда на мешке» */
export function noteWorkoutText(session: { kind: 'boxing' | 'other'; notes: string | null }): string {
  return `${NOTE_KIND_TITLES[session.kind]} — ${session.notes ?? ''}`
}

/** What formatting and volume need from a set, recorded or planned. */
export interface SetLike {
  weight_kg: number
  per_side: boolean
  reps: number
  side: 'R' | 'L' | null
  warmup: boolean
}

/** 12.5 → "12,5": numbers on screen use the Russian decimal comma. */
export function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100).replace('.', ',')
}

/** "12,5" or "12.5" → 12.5; null for anything that is not a non-negative number. */
export function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(',', '.')
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(cleaned)) return null
  return Number(cleaned)
}

function oneSet(s: SetLike): string {
  const weight = formatNumber(s.weight_kg) + (s.per_side ? '/ст' : '')
  let text = `${weight}×${s.reps}`
  if (s.side) text += s.side === 'R' ? ' П' : ' Л'
  return (s.warmup ? 'р ' : '') + text
}

/** Sets of one exercise as text, the same rules as the bot (bot/setfmt.py):
 *  identical neighbours collapse — "12×10 ×5", "50×10, 55×8", "25/ст×8 П". */
export function formatSets(sets: SetLike[]): string {
  const groups: string[][] = []
  for (const s of sets) {
    const text = oneSet(s)
    const last = groups[groups.length - 1]
    if (last && last[0] === text) last.push(text)
    else groups.push([text])
  }
  return groups.map(g => g[0] + (g.length > 1 ? ` ×${g.length}` : '')).join(', ')
}

/** The weight actually lifted: a per-side weight counts twice. */
export function effectiveWeight(s: SetLike): number {
  return s.per_side ? s.weight_kg * 2 : s.weight_kg
}

/** Volume as the server counts it: weight × reps over working (non-warm-up) sets. */
export function setsVolume(sets: SetLike[]): number {
  return sets.reduce((sum, s) => (s.warmup ? sum : sum + effectiveWeight(s) * s.reps), 0)
}

export function sessionVolume(session?: WorkoutSession | null): number {
  return session ? setsVolume(session.sets) : 0
}

/** Exercises of a finished workout in their order, each with its sets in set order.
 *  Exercises that ended up without sets are left out. */
export function exercisesWithSets<S extends SetLike & { exercise: string; set_no: number; id: number }>(
  session: { exercises: { exercise: string; order: number }[]; sets: S[] },
): { exercise: string; sets: S[] }[] {
  const names = [...session.exercises].sort((a, b) => a.order - b.order).map(e => e.exercise)
  for (const s of session.sets) if (!names.includes(s.exercise)) names.push(s.exercise)
  return names
    .map(exercise => ({
      exercise,
      sets: session.sets
        .filter(s => s.exercise === exercise)
        .sort((a, b) => a.set_no - b.set_no || a.id - b.id),
    }))
    .filter(e => e.sets.length > 0)
}

export const EFFORT_LABELS = {
  easy: 'легко',
  fail_first: 'отказ с первого',
  assisted: 'с помощью',
} as const
