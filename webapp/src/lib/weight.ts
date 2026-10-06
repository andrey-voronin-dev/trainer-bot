import type { BodyWeightEntry } from '../api/types'
import { addDays } from './calendar'
import { mskDate } from './time'

// The same rules as the server (bot/db/overview.py): the last entry of a Moscow day stands for
// the day; «среднее за 7 дней» is the mean of today and the six days before it; «за неделю» is
// that mean minus the same mean a week earlier.

export interface WeightSummary {
  kg: number
  day: string
  avg7: number | null
  weekChange: number | null
}

const round1 = (v: number) => Math.round(v * 10) / 10

/** Moscow day → its last entry, in the order of days. */
export function weightByDay(entries: BodyWeightEntry[]): Map<string, number> {
  const sorted = [...entries].sort((a, b) => a.logged_at.localeCompare(b.logged_at) || a.id - b.id)
  const days = new Map<string, number>()
  for (const e of sorted) days.set(mskDate(e.logged_at), e.weight_kg)
  return new Map([...days.entries()].sort(([a], [b]) => a.localeCompare(b)))
}

export function mean7(days: Map<string, number>, end: string): number | null {
  const from = addDays(end, -6)
  const values = [...days.entries()].filter(([d]) => d >= from && d <= end).map(([, kg]) => kg)
  return values.length ? round1(values.reduce((a, b) => a + b, 0) / values.length) : null
}

export function weightSummary(entries: BodyWeightEntry[], today: string): WeightSummary | null {
  if (entries.length === 0) return null
  const days = weightByDay(entries)
  const sorted = [...entries].sort((a, b) => a.logged_at.localeCompare(b.logged_at) || a.id - b.id)
  const last = sorted[sorted.length - 1]
  const now = mean7(days, today)
  const before = mean7(days, addDays(today, -7))
  return {
    kg: last.weight_kg,
    day: mskDate(last.logged_at),
    avg7: now,
    weekChange: now !== null && before !== null ? round1(now - before) : null,
  }
}

/** A change worth noticing is green (from 0,2 kg, as on the boards), a small one plain. */
export const changeColor = (change: number | null) =>
  change === null ? 'var(--hint)' : Math.abs(change) >= 0.2 ? 'var(--green)' : 'var(--text)'

/** «+0.2», «-0.3», «0.0» — for digits (a point, DSEG has «-» but no «+»). */
export function signed(change: number): { sign: string; digits: string } {
  const text = Math.abs(change).toFixed(1)
  return { sign: change > 0 ? '+' : change < 0 ? '-' : '', digits: text }
}
