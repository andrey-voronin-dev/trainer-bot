/** Rows of one exercise for one person on the workout screen: the sets already
 *  recorded plus the planned ones, prefilled from the last time. Pure functions —
 *  the screen keeps an ExercisePlan per (session, exercise) and replaces it. */
import type { LastSet, LiveExercise, LiveSet } from '../api/types'

export type RowStatus = 'planned' | 'saving' | 'saved' | 'failed'

export interface Row {
  key: string
  /** Idempotency key of the POST; a retry after a network error reuses it. */
  uid: string
  status: RowStatus
  setId: number | null   // once the server has stored the set
  setNo: number | null   // given when ✓ is pressed
  weight: number | null  // null: first time, nothing to prefill — ✓ is off until entered
  reps: number
  perSide: boolean
  side: 'R' | 'L' | null
  warmup: boolean
}

export interface ExercisePlan {
  rows: Row[]
  perSide: boolean  // «вес на сторону»
  sides: boolean    // «по сторонам П/Л»
}

/** First time doing an exercise: five sets of ten, weight to be entered. */
export const FIRST_TIME_SETS = 5
export const FIRST_TIME_REPS = 10

let counter = 0
function nextKey(): string {
  counter += 1
  return `row-${counter}`
}

/** UUID v4 for client_uid; crypto.randomUUID is missing in older Telegram webviews. */
export function newUid(): string {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  const bytes = new Uint8Array(16)
  if (c?.getRandomValues) c.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** A new planned row; only the set's values are taken from `fields`, never its identity. */
function plannedRow({ weight, reps, perSide, side, warmup }: Pick<Row, 'weight' | 'reps' | 'perSide' | 'side' | 'warmup'>): Row {
  return { key: nextKey(), uid: newUid(), status: 'planned', setId: null, setNo: null, weight, reps, perSide, side, warmup }
}

export function savedRow(set: LiveSet): Row {
  return {
    key: nextKey(), uid: set.client_uid, status: 'saved', setId: set.id, setNo: set.set_no,
    weight: set.weight_kg, reps: set.reps, perSide: set.per_side, side: set.side, warmup: set.warmup,
  }
}

function fromLast(s: LastSet): Pick<Row, 'weight' | 'reps' | 'perSide' | 'side' | 'warmup'> {
  return { weight: s.weight_kg, reps: s.reps, perSide: s.per_side, side: s.side, warmup: s.warmup }
}

/** Rows when the exercise is opened: the recorded sets, then as many planned rows as the
 *  last time had sets (same weight, reps, per side, side, warm-up) beyond those. */
export function initialPlan(ex: LiveExercise): ExercisePlan {
  const recorded = [...ex.sets].sort((a, b) => a.set_no - b.set_no || a.id - b.id).map(savedRow)
  const last = ex.last?.sets ?? []
  const perSide = last.length > 0 ? last.some(s => s.per_side) : recorded.some(r => r.perSide)
  const sides = last.length > 0 ? last.some(s => s.side !== null) : recorded.some(r => r.side !== null)
  let template = last.map(fromLast)
  if (template.length === 0) {
    const firstTime = { weight: null, reps: FIRST_TIME_REPS, perSide, side: null, warmup: false }
    template = Array.from({ length: FIRST_TIME_SETS }, () => ({ ...firstTime }))
    if (sides) template = template.flatMap(t => [{ ...t, side: 'R' as const }, { ...t, side: 'L' as const }])
  }
  // Nothing to prefill from: carry on with the weight of the last working set recorded today.
  const lastWorking = [...recorded].reverse().find(r => !r.warmup)
  const planned = template.slice(recorded.length).map(t =>
    plannedRow(t.weight === null && lastWorking ? { ...t, weight: lastWorking.weight } : t))
  return { rows: [...recorded, ...planned], perSide, sides }
}

/** The row ✓ records next: the first one not yet sent. */
export function activeRow(plan: ExercisePlan): Row | undefined {
  return plan.rows.find(r => r.status === 'planned')
}

export function isRecorded(row: Row): boolean {
  return row.status !== 'planned'
}

function update(plan: ExercisePlan, key: string, change: Partial<Row>): ExercisePlan {
  return { ...plan, rows: plan.rows.map(r => (r.key === key ? { ...r, ...change } : r)) }
}

/** New weight of a row. For a row not yet recorded the weight carries over to the rows
 *  after it that are not recorded either (warm-ups only to warm-ups, working sets only to
 *  working sets): the next sets are usually done with the same weight. */
export function setWeight(plan: ExercisePlan, key: string, weight: number | null): ExercisePlan {
  const index = plan.rows.findIndex(r => r.key === key)
  const row = plan.rows[index]
  if (!row) return plan
  if (isRecorded(row)) return update(plan, key, { weight })
  return {
    ...plan,
    rows: plan.rows.map((r, i) =>
      i === index || (i > index && !isRecorded(r) && r.warmup === row.warmup) ? { ...r, weight } : r),
  }
}

export function setReps(plan: ExercisePlan, key: string, reps: number): ExercisePlan {
  return update(plan, key, { reps: Math.max(0, reps) })
}

export function toggleWarmup(plan: ExercisePlan, key: string): ExercisePlan {
  const row = plan.rows.find(r => r.key === key)
  return row ? update(plan, key, { warmup: !row.warmup }) : plan
}

export function removeRow(plan: ExercisePlan, key: string): ExercisePlan {
  return { ...plan, rows: plan.rows.filter(r => r.key !== key) }
}

/** «вес на сторону» applies to the rows not recorded yet; recorded ones keep their flag. */
export function setPerSide(plan: ExercisePlan, perSide: boolean): ExercisePlan {
  return { ...plan, perSide, rows: plan.rows.map(r => (isRecorded(r) ? r : { ...r, perSide })) }
}

/** «по сторонам П/Л»: on — every planned row becomes a pair П, Л; off — the pairs fold back. */
export function setSides(plan: ExercisePlan, sides: boolean): ExercisePlan {
  if (sides === plan.sides) return plan
  const rows: Row[] = []
  for (const r of plan.rows) {
    if (isRecorded(r)) rows.push(r)
    else if (sides) rows.push({ ...r, side: 'R' }, plannedRow({ ...r, side: 'L' }))
    else if (r.side !== 'L') rows.push({ ...r, side: null })
  }
  return { ...plan, sides, rows }
}

/** One more planned set like the last row (a pair П, Л when sides are on). */
export function addRow(plan: ExercisePlan): ExercisePlan {
  const last = plan.rows[plan.rows.length - 1]
  const base = {
    weight: last?.weight ?? null, reps: last?.reps ?? FIRST_TIME_REPS,
    perSide: plan.perSide, warmup: false,
  }
  const added = plan.sides
    ? [plannedRow({ ...base, side: 'R' }), plannedRow({ ...base, side: 'L' })]
    : [plannedRow({ ...base, side: null })]
  return { ...plan, rows: [...plan.rows, ...added] }
}

/** set_no for the next recorded set: after every set already sent (one numbering for П and Л). */
export function nextSetNo(plan: ExercisePlan): number {
  return plan.rows.reduce((max, r) => (r.setNo !== null && isRecorded(r) ? Math.max(max, r.setNo) : max), 0) + 1
}

/** ✓ pressed: the row is being sent with the next set_no. */
export function markSending(plan: ExercisePlan, key: string): ExercisePlan {
  const row = plan.rows.find(r => r.key === key)
  if (!row) return plan
  return update(plan, key, { status: 'saving', setNo: row.setNo ?? nextSetNo(plan) })
}

export function markSaved(plan: ExercisePlan, key: string, set: LiveSet): ExercisePlan {
  return update(plan, key, { status: 'saved', setId: set.id, setNo: set.set_no })
}

export function markFailed(plan: ExercisePlan, key: string): ExercisePlan {
  return update(plan, key, { status: 'failed' })
}

/** «Отменить»: the row is planned again. A set deleted on the server needs a fresh
 *  client_uid; one that never got through keeps its uid, so if it did reach the server
 *  after all, the next ✓ returns that set instead of making a second one. */
export function markUndone(plan: ExercisePlan, key: string, keepUid = false): ExercisePlan {
  const row = plan.rows.find(r => r.key === key)
  if (!row) return plan
  return update(plan, key, { status: 'planned', setId: null, setNo: null, uid: keepUid ? row.uid : newUid() })
}

/** The row as a set for formatting and volume (rows without a weight count as 0). */
export function rowAsSet(r: Row) {
  return { weight_kg: r.weight ?? 0, per_side: r.perSide, reps: r.reps, side: r.side, warmup: r.warmup }
}

export function recordedCount(plan: ExercisePlan): number {
  return plan.rows.filter(r => r.status === 'saved').length
}
