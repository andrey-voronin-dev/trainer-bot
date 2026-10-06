import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { api } from '../../api/client'
import type {
  Effort, ExerciseDictionary, LiveExercise, LiveSession, LiveSet, LiveWorkout as Live, NewSetRequest,
} from '../../api/types'
import {
  activeRow, addRow, initialPlan, isRecorded, lastTop, markFailed, markSaved, markSending, markUndone,
  removeRow, setNumber, setReps, setSides, setWeight, toggleWarmup,
  type ExercisePlan, type Row,
} from '../../lib/liveRows'
import { toneOf, type PersonTone } from '../../lib/people'
import { formatNumber, parseNumber } from '../../lib/sets'
import { confirmAction, tg } from '../../lib/telegram'
import { dayMonth, mskDate, mskTime, utc } from '../../lib/time'
import Digits from '../Digits'
import { BackIcon, CheckIcon, PlusIcon, SwapIcon } from '../Icons'
import ExercisePicker, { AddExercisesError } from './ExercisePicker'
import FinishSheet from './FinishSheet'
import { useLastTops } from './lastTops'
import MarksSheet, { type Marks } from './MarksSheet'
import PlanSheet from './PlanSheet'
import { dsegNumber } from './SetRow'
import Sheet from './Sheet'

interface Props {
  initial: Live
  meId: number
  onClose: () => void
  onFinished: () => void
  /** «Удалить тренировку»: the workout is gone, as if it had never been started. */
  onDeleted: () => void
}

export const UNDO_MS = 3000

type Plans = Record<string, ExercisePlan>

const planKey = (sessionId: number, exercise: string) => `${sessionId}\u0000${exercise}`

/** Plans for exercises that do not have one yet; existing plans (with unsent edits) stay. */
function withPlans(live: Live, existing: Plans = {}): Plans {
  const plans = { ...existing }
  for (const s of live.sessions) {
    for (const ex of s.exercises) {
      const key = planKey(s.session_id, ex.exercise)
      if (!plans[key]) plans[key] = initialPlan(ex)
    }
  }
  return plans
}

/** One person's view: the exercise on the scoreboard and the ones unfolded in «План». */
interface PersonView {
  current: string | null
  expanded: string[]
}

const NO_VIEW: PersonView = { current: null, expanded: [] }

function hasSetsToDo(plans: Plans, sessionId: number, exercise: string): boolean {
  const plan = plans[planKey(sessionId, exercise)]
  return !!plan && !!activeRow(plan)
}

/** On opening: the first exercise with sets still to do is on the scoreboard (and unfolded in the plan). */
function initialView(s: LiveSession, plans: Plans): PersonView {
  const first = s.exercises.find(e => hasSetsToDo(plans, s.session_id, e.exercise)) ?? s.exercises[0]
  return first ? { current: first.exercise, expanded: [first.exercise] } : NO_VIEW
}

/** The exercise on a person's scoreboard: the current one, else the first with sets to do. */
function currentOf(s: LiveSession, view: PersonView, plans: Plans): string | null {
  if (view.current && s.exercises.some(e => e.exercise === view.current)) return view.current
  return (s.exercises.find(e => hasSetsToDo(plans, s.session_id, e.exercise)) ?? s.exercises[0])?.exercise ?? null
}

/** After the last planned set of `done`: the next exercise with sets to do — after it first,
 *  then from the top. */
function nextToDo(s: LiveSession, done: string, plans: Plans): string | null {
  const names = s.exercises.map(e => e.exercise)
  const at = names.indexOf(done)
  const order = [...names.slice(at + 1), ...names.slice(0, Math.max(0, at))]
  return order.find(name => hasSetsToDo(plans, s.session_id, name)) ?? null
}

/** Short names for the row of exercises: the fewest first words that tell it from the others
 *  of the list («Румынская тяга» → «румынская», «Подъём гантелей…» / «Подъём ног…» → two words). */
export function shortNames(names: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of names) {
    const words = name.split(/\s+/)
    let k = 1
    const clash = (n: number) => names.some(other => other !== name && other.split(/\s+/).slice(0, n).join(' ') === words.slice(0, n).join(' '))
    while (k < words.length && (clash(k) || words[k - 1].length <= 2)) k += 1  // not «подъём на»
    out[name] = words.slice(0, k).join(' ')
  }
  return out
}

interface Undo {
  planKey: string
  rowKey: string
  label: string
  personIdx: number
  sessionId: number
  view: PersonView  // as it was before the set moved the scoreboard on
}

interface Selection {
  planKey: string
  rowKey: string
}

/** Moving exercises: the order is on the screen at once and goes to the server when the finger
 *  is lifted. One request per person at a time; a move made meanwhile waits and only the last
 *  one is sent. `confirmed` is the order the server has, to go back to on an error. */
interface OrderSync {
  inFlight: boolean
  queued: string[] | null
  confirmed: string[]
}

type SheetState =
  | null
  | { kind: 'row'; exercise: string; rowKey: string }
  | { kind: 'remove'; exercise: string }
  | { kind: 'picker' }
  | { kind: 'marks' }
  | { kind: 'weight' }
  | { kind: 'finish' }
  | { kind: 'delete' }

const WEIGHT_STEPS = [-2.5, -0.5, 0.5, 2.5]
const stepLabel = (d: number) => (d < 0 ? '−' : '+') + formatNumber(Math.abs(d))

const isDone = (r: Row) => r.status === 'saved' || r.status === 'saving'

/** «0:41» since the start. */
function elapsed(startedAt: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - utc(startedAt).getTime()) / 60_000))
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/** One person's scoreboard: the exercise, «прошлый раз», the weight in cells as big as the room
 *  allows, «× reps», and a bar per set (green recorded, the person's colour now, unlit ahead). */
function Board({
  ex, plan, target, weight, reps, tone, label, turn, compact, editing, onClick,
}: {
  ex: LiveExercise | undefined
  plan: ExercisePlan | undefined
  target: Row | undefined
  weight: number | null
  reps: number
  tone: PersonTone
  label: string | null
  turn: 'ход' | 'ждёт' | null
  compact: boolean
  editing: string | null  // «правка подхода 2»
  onClick?: () => void
}) {
  const waiting = turn === 'ждёт'
  const color = waiting ? tone.dim : tone.color
  const top = ex ? lastTop(ex) : null
  const weightText = weight === null ? '' : dsegNumber(weight)
  const cells = Math.max(compact ? 2 : 3, weightText.replace('.', '').length)
  const side = target?.side ?? null
  const rows = plan?.rows ?? []
  const groups: Row[][] = []
  for (const r of rows) {
    if (plan?.sides && r.side === 'L' && groups.length > 0 && groups[groups.length - 1].length === 1) groups[groups.length - 1].push(r)
    else groups.push([r])
  }
  const bar = (r: Row) => (
    <span
      key={r.key}
      className="sg lb-bar"
      style={{
        background: isDone(r) ? 'var(--green)' : r.status === 'failed' ? 'var(--danger)' : r.key === target?.key ? color : tone.ghost,
      }}
    />
  )
  const recorded = rows.filter(isDone).length
  const showTop = !!(label || turn || plan?.sides)
  const content = (
    <>
      {showTop && (
        <div className="lb-top">
          <span className="lb-who">
            {label && <span className="t-l" style={{ color: tone.color }}>{label}</span>}
            {!compact && ex && <span className="t-h2 lb-ex">{ex.exercise}</span>}
          </span>
          <span className="lb-tags">
            {plan?.sides && (
              <span className="pl" style={{ '--pc': color } as CSSProperties} aria-label={side === 'L' ? 'сейчас левая' : 'сейчас правая'}>
                <span className={side !== 'L' ? 'on' : undefined}>п</span>
                <span className={side === 'L' ? 'on' : undefined}>л</span>
              </span>
            )}
            {turn === 'ход' && <span className="lb-turn" style={{ color: tone.color }}>ход</span>}
            {turn === 'ждёт' && <span className="t-l">ждёт</span>}
          </span>
        </div>
      )}
      {(compact || !showTop) && ex && (
        <span className={compact ? 't-bs lb-name lb-ex' : 't-h2 lb-ex'} style={waiting ? { color: '#C9C3B8' } : undefined}>{ex.exercise}</span>
      )}
      {!ex && <span className="t-h2">Упражнений пока нет</span>}
      <div className="t-s t-tn">
        {editing ?? (top ? `прошлый раз ${formatNumber(top.weight)} × ${top.reps}` : ex ? 'впервые — введи вес' : '')}
      </div>
      <div className="lb-digits" style={{ '--g': tone.ghost, color, '--cells': cells } as CSSProperties}>
        <div className="lb-w-line">
          <Digits value={weightText} cells={cells} className="tb lb-w" label={weight === null ? 'вес не введён' : `${weightText} кг`} />
          <span className="t-s lb-kg">кг</span>
        </div>
        <div className="n tb lb-r" aria-label={`${reps} повторов`}>
          <span aria-hidden="true">×</span><Digits value={reps} cells={2} label="" />
        </div>
      </div>
      <div className="lb-bars" aria-label={`Записано ${recorded} из ${rows.length}`}>
        {groups.map((g, i) => (g.length > 1 ? <span key={i} className="lb-pair">{g.map(bar)}</span> : bar(g[0])))}
      </div>
    </>
  )
  const style = { borderColor: waiting ? 'transparent' : tone.color } as CSSProperties
  return onClick ? (
    <button type="button" className={`lb t-c6${compact ? ' lb--compact' : ''}`} style={style} onClick={onClick} aria-label={`${label}: ждёт`}>
      {content}
    </button>
  ) : (
    <section className={`lb t-c6${compact ? ' lb--compact' : ''}`} style={style} aria-label={compact ? `${label}: ход` : 'Табло'}>{content}</section>
  )
}

/** The workout in progress (TR08–TR13, TR20, CL06–CL09, CL14): the scoreboard of the current set,
 *  the row of exercises, the steppers and the big «Записать подход N». Everything recorded is on
 *  the server at once; only planned sets, unsent edits and the views live here, so closing the
 *  app loses no sets. The whole plan, the marks and finishing are sheets over it. */
export default function LiveWorkout({ initial, meId, onClose, onFinished, onDeleted }: Props) {
  const [live, setLive] = useState(initial)
  const liveRef = useRef(initial)
  const plansRef = useRef(withPlans(initial))
  const [plans, setPlans] = useState(plansRef.current)
  const viewsRef = useRef<Record<number, PersonView>>(
    Object.fromEntries(initial.sessions.map(s => [s.session_id, initialView(s, plansRef.current)])),
  )
  const [views, setViews] = useState(viewsRef.current)
  const [personIdx, setPersonIdx] = useState(() => Math.max(0, initial.sessions.findIndex(s => s.user.id === meId)))
  const [alternate, setAlternate] = useState(initial.sessions.length > 1)
  const [selected, setSelected] = useState<Selection | null>(null)
  const [draft, setDraft] = useState<{ weight: number | null; reps: number } | null>(null)
  const [undo, setUndo] = useState<Undo | null>(null)
  const undoTimer = useRef<number | null>(null)
  const pending = useRef(new Map<string, Promise<LiveSet | null>>())
  const [sheet, setSheet] = useState<SheetState>(null)
  const [planOpen, setPlanOpen] = useState(false)
  const [weightText, setWeightText] = useState('')
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const orders = useRef(new Map<number, OrderSync>())

  useEffect(() => {
    api.get<ExerciseDictionary>('/api/exercises').then(setDictionary).catch(() => {})
    const clock = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      window.clearInterval(clock)
      if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    }
  }, [])

  // «Свернуть» is Telegram's back button; outside Telegram a ‹ in the header does it.
  const backButton = tg?.BackButton
  useEffect(() => {
    if (!backButton) return
    backButton.show()
    backButton.onClick(onClose)
    return () => { backButton.offClick(onClose); backButton.hide() }
  }, [backButton, onClose])

  /** Plans change through here only, so two quick taps never work from a stale copy. */
  function mutate(key: string, change: (p: ExercisePlan) => ExercisePlan): ExercisePlan {
    const next = { ...plansRef.current, [key]: change(plansRef.current[key]) }
    plansRef.current = next
    setPlans(next)
    return next[key]
  }

  function setView(sessionId: number, change: (v: PersonView) => PersonView) {
    viewsRef.current = { ...viewsRef.current, [sessionId]: change(viewsRef.current[sessionId] ?? NO_VIEW) }
    setViews(viewsRef.current)
  }

  /** A session as the server returned it; plans are added for new exercises only. */
  function applySession(updated: LiveSession) {
    const current = liveRef.current
    const next = { ...current, sessions: current.sessions.map(s => (s.session_id === updated.session_id ? updated : s)) }
    liveRef.current = next
    setLive(next)
    plansRef.current = withPlans(next, plansRef.current)
    setPlans(plansRef.current)
  }

  const session = live.sessions[personIdx]
  const sid = session.session_id
  const view = views[sid] ?? NO_VIEW
  const many = live.sessions.length > 1
  const currentName = currentOf(session, view, plans)
  const currentKey = currentName ? planKey(sid, currentName) : null
  const currentPlan = currentKey ? plans[currentKey] : undefined
  const active = currentPlan ? activeRow(currentPlan) : undefined
  const selectedRow = selected ? plans[selected.planKey]?.rows.find(r => r.key === selected.rowKey) : undefined
  const target = selectedRow ?? active
  const targetKey = selectedRow ? selected!.planKey : currentKey
  const targetPlan = targetKey ? plans[targetKey] : undefined
  const targetNumber = targetPlan && target ? setNumber(targetPlan, target) : 0
  const editingRecorded = !!target && isRecorded(target)
  const shownWeight = editingRecorded && draft ? draft.weight : target?.weight ?? null
  const shownReps = editingRecorded && draft ? draft.reps : target?.reps ?? 0
  /** «Тренер» for yourself when two train (the trainer), otherwise the name. */
  const labelOf = (s: LiveSession) => (s.user.id === meId ? 'Тренер' : s.user.first_name)
  const boardLabel = (s: LiveSession) => (many || s.user.id !== meId ? labelOf(s) : null)
  const tone = toneOf(session.user.id === meId)

  const title = useMemo(() => {
    const groups: string[] = []
    for (const s of live.sessions) {
      for (const ex of s.exercises) {
        const group = dictionary?.exercises.find(d => d.name === ex.exercise)?.group
        if (group && !groups.includes(group)) groups.push(group)
      }
    }
    const text = groups.join(' + ') || 'Тренировка'
    return text[0].toUpperCase() + text.slice(1)
  }, [live, dictionary])

  function resetEditor() {
    setSelected(null)
    setDraft(null)
  }

  function goPerson(i: number) {
    setPersonIdx(i)
    resetEditor()
  }

  /** A chip in the row of exercises: that exercise goes on the scoreboard. */
  function goExercise(name: string) {
    setView(sid, v => ({ current: name, expanded: v.expanded.includes(name) ? v.expanded : [...v.expanded, name] }))
    resetEditor()
  }

  /** «План»: a tap on an exercise folds or unfolds it; unfolding puts it on the scoreboard. */
  function toggleExercise(name: string) {
    const open = (viewsRef.current[sid] ?? NO_VIEW).expanded.includes(name)
    setView(sid, v => (open
      ? { ...v, expanded: v.expanded.filter(n => n !== name) }
      : { current: name, expanded: [...v.expanded, name] }))
    if (open && selected?.planKey === planKey(sid, name)) resetEditor()
  }

  // ── Order ───────────────────────────────────────────────────────────

  /** The exercises of a session in this order on the screen; rows, marks and views stay. */
  function showOrder(sessionId: number, names: string[]) {
    const current = liveRef.current
    const next = {
      ...current,
      sessions: current.sessions.map(s => {
        if (s.session_id !== sessionId) return s
        const byName = new Map(s.exercises.map(e => [e.exercise, e]))
        return { ...s, exercises: names.map((n, i) => ({ ...byName.get(n)!, order: i + 1 })) }
      }),
    }
    liveRef.current = next
    setLive(next)
  }

  /** A move in «План»: on the screen now, to the server after; any exercise may move, with
   *  recorded sets too. On an error the order the server has comes back. */
  function moveExercises(sessionId: number, names: string[]) {
    const s = liveRef.current.sessions.find(x => x.session_id === sessionId)
    if (!s) return
    const current = s.exercises.map(e => e.exercise)
    if (names.length !== current.length || names.some(n => !current.includes(n))) return  // the list changed meanwhile
    const sync = orders.current.get(sessionId) ?? { inFlight: false, queued: null, confirmed: current }
    orders.current.set(sessionId, sync)
    if (!sync.inFlight) sync.confirmed = current
    showOrder(sessionId, names)
    if (sync.inFlight) sync.queued = names
    else void sendOrder(sessionId, names)
  }

  async function sendOrder(sessionId: number, names: string[]) {
    const sync = orders.current.get(sessionId)!
    sync.inFlight = true
    try {
      const updated = await api.put<LiveSession>(`/api/live/sessions/${sessionId}/exercises`, names)
      sync.confirmed = names
      const queued = sync.queued
      sync.queued = null
      if (queued) { void sendOrder(sessionId, queued); return }
      sync.inFlight = false
      applySession(updated)
    } catch (e) {
      sync.inFlight = false
      sync.queued = null
      showOrder(sessionId, sync.confirmed)
      tg?.HapticFeedback?.notificationOccurred('error')
      setError(`Порядок не сохранился, вернул как было: ${e instanceof Error ? e.message : 'ошибка сети'}`)
    }
  }

  // ── Recording ───────────────────────────────────────────────────────

  function send(sessionId: number, exerciseName: string, pk: string, row: Row): Promise<LiveSet | null> {
    const body: NewSetRequest = {
      client_uid: row.uid, exercise: exerciseName, set_no: row.setNo!, weight_kg: row.weight!,
      per_side: false, reps: row.reps, side: row.side, warmup: row.warmup,
    }
    const request = api.post<LiveSet>(`/api/live/sessions/${sessionId}/sets`, body).then(
      saved => { mutate(pk, p => markSaved(p, row.key, saved)); return saved },
      () => {
        mutate(pk, p => markFailed(p, row.key))
        tg?.HapticFeedback?.notificationOccurred('error')
        return null
      },
    )
    pending.current.set(row.key, request)
    return request
  }

  function record(exercise: string, row: Row) {
    if (row.weight === null) return
    const pk = planKey(sid, exercise)
    const before = viewsRef.current[sid] ?? NO_VIEW
    const updated = mutate(pk, p => markSending(p, row.key))
    const sending = updated.rows.find(r => r.key === row.key)!
    const n = setNumber(updated, sending)
    const what = sending.side === 'R' ? 'правая записана' : sending.side === 'L' ? 'левая записана' : `подход ${n} записан`
    tg?.HapticFeedback?.impactOccurred('medium')
    showUndo({
      planKey: pk, rowKey: row.key, personIdx, sessionId: sid, view: before,
      label: `${many ? `${labelOf(session)}: ` : ''}${what} · ${dsegNumber(sending.weight ?? 0)} × ${sending.reps}`,
    })
    resetEditor()
    if (!activeRow(updated)) {
      // The last planned set: the next exercise with sets to do goes on the scoreboard.
      const next = nextToDo(session, exercise, plansRef.current)
      setView(sid, v => ({
        current: next ?? exercise,
        expanded: [...v.expanded.filter(x => x !== exercise && x !== next), ...(next ? [next] : [])],
      }))
    } else {
      setView(sid, v => ({ ...v, current: exercise }))
    }
    if (alternate && many) setPersonIdx((personIdx + 1) % live.sessions.length)
    void send(sid, exercise, pk, sending)
  }

  function retry(sessionId: number, exercise: string, row: Row) {
    const pk = planKey(sessionId, exercise)
    const again = mutate(pk, p => ({
      ...p, rows: p.rows.map(r => (r.key === row.key ? { ...r, status: 'saving' as const } : r)),
    })).rows.find(r => r.key === row.key)!
    void send(sessionId, exercise, pk, again)
  }

  function showUndo(u: Undo) {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    setUndo(u)
    undoTimer.current = window.setTimeout(() => setUndo(null), UNDO_MS)
  }

  function hideUndo() {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    setUndo(null)
  }

  async function undoLast() {
    if (!undo) return
    const u = undo
    hideUndo()
    const saved = await (pending.current.get(u.rowKey) ?? Promise.resolve(null))
    const row = plansRef.current[u.planKey]?.rows.find(r => r.key === u.rowKey)
    const setId = row?.setId ?? saved?.id ?? null
    if (setId !== null) {
      try {
        await api.delete(`/api/live/sets/${setId}`)
      } catch (e) {
        setError(`Не удалось отменить: ${e instanceof Error ? e.message : 'ошибка сети'}`)
        return
      }
    }
    mutate(u.planKey, p => markUndone(p, u.rowKey, setId === null))
    setView(u.sessionId, () => u.view)
    setPersonIdx(u.personIdx)
    resetEditor()
  }

  // ── Editing ─────────────────────────────────────────────────────────

  /** A set tapped in «План»: a failed one is sent again; another one goes on the scoreboard
   *  to be edited (the next set to record just goes back to recording). */
  function tapRow(exercise: string, row: Row) {
    if (row.status === 'failed') { retry(sid, exercise, row); return }
    if (row.status === 'saving') return
    const pk = planKey(sid, exercise)
    setView(sid, v => ({ ...v, current: exercise }))
    setPlanOpen(false)
    const first = activeRow(plansRef.current[pk])
    if (row.key === first?.key) { resetEditor(); return }
    setSelected({ planKey: pk, rowKey: row.key })
    setDraft(row.status === 'saved' ? { weight: row.weight, reps: row.reps } : null)
  }

  function changeWeight(value: number) {
    if (!target || !targetKey) return
    const weight = Math.max(0, Math.round(value * 100) / 100)
    if (editingRecorded) setDraft(d => ({ reps: d?.reps ?? target.reps, weight }))
    else mutate(targetKey, p => setWeight(p, target.key, weight))
  }

  function changeReps(value: number) {
    if (!target || !targetKey) return
    const reps = Math.max(0, Math.round(value))
    if (editingRecorded) setDraft(d => ({ weight: d?.weight ?? target.weight, reps }))
    else mutate(targetKey, p => setReps(p, target.key, reps))
  }

  async function saveRecordedEdit() {
    if (!target || !targetKey || !draft || target.setId === null || draft.weight === null) return
    try {
      // the weight on the screen is the full weight: an older per-side set becomes a plain one
      await api.patch<LiveSet>(`/api/live/sets/${target.setId}`, { weight_kg: draft.weight, reps: draft.reps, per_side: false })
      mutate(targetKey, p => setReps(setWeight(p, target.key, draft.weight), target.key, draft.reps))
      resetEditor()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function toggleRowWarmup(exercise: string, row: Row) {
    setSheet(null)
    if (row.status === 'saved' && row.setId !== null) {
      try {
        await api.patch<LiveSet>(`/api/live/sets/${row.setId}`, { warmup: !row.warmup })
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Ошибка')
        return
      }
    }
    mutate(planKey(sid, exercise), p => toggleWarmup(p, row.key))
  }

  async function deleteRow(exercise: string, row: Row, number: number) {
    setSheet(null)
    if (row.status === 'saved' && row.setId !== null) {
      const text = `${dsegNumber(row.weight ?? 0)} × ${row.reps}`
      if (!(await confirmAction(`Удалить подход ${number} (${text})? Это нельзя отменить.`))) return
      try {
        await api.delete(`/api/live/sets/${row.setId}`)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Ошибка')
        return
      }
    }
    if (selected?.rowKey === row.key) resetEditor()
    mutate(planKey(sid, exercise), p => removeRow(p, row.key))
  }

  // ── Exercise marks, list ────────────────────────────────────────────

  async function markExercise(exercise: string, change: { effort?: Effort | null; note?: string | null }) {
    try {
      const updated = await api.patch<LiveSession>(
        `/api/live/sessions/${sid}/exercises/${encodeURIComponent(exercise)}`, change,
      )
      applySession(updated)
      tg?.HapticFeedback?.selectionChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  /** «Пометки» → «Сохранить»: only what changed goes to the server. */
  async function saveMarks(marks: Marks) {
    setSheet(null)
    const ex = currentName ? session.exercises.find(e => e.exercise === currentName) : undefined
    if (!ex) return
    if (target && targetKey === currentKey && marks.warmup !== target.warmup) await toggleRowWarmup(ex.exercise, target)
    const change: { effort?: Effort | null; note?: string | null } = {}
    if (marks.effort !== ex.effort) change.effort = marks.effort
    if (marks.note !== ex.note) change.note = marks.note
    if (Object.keys(change).length > 0) await markExercise(ex.exercise, change)
  }

  /** Whether something is in progress for the person: the exercise on their scoreboard has sets to do. */
  function inProgress(sessionId: number): boolean {
    const s = liveRef.current.sessions.find(x => x.session_id === sessionId)
    if (!s) return false
    const name = currentOf(s, viewsRef.current[sessionId] ?? NO_VIEW, plansRef.current)
    return !!name && hasSetsToDo(plansRef.current, sessionId, name)
  }

  /** Whether the person has any planned set left anywhere in their list (an empty workout has none). */
  function hasSetsToDoAnywhere(sessionId: number): boolean {
    const s = liveRef.current.sessions.find(x => x.session_id === sessionId)
    return !!s && s.exercises.some(e => hasSetsToDo(plansRef.current, sessionId, e.exercise))
  }

  /** «Добавить N»: the ticked exercises, in the order they were tapped, go to the end of the
   *  current person's list and of those ticked «И <имя> тоже»; each gets rows from their own
   *  last time. Who moves is decided before anything is added:
   *  - one exercise: the current person moves to it;
   *  - several: the current person moves to the first only with no planned set left
   *    anywhere (an empty workout too), otherwise the new ones wait at the end;
   *  - somebody else moves to the first only when nothing is in progress for them.
   *  Requests go one by one (the database takes one writer at a time); if one fails, what
   *  went in stays and AddExercisesError says which. */
  async function addExercises(names: string[], alsoFor: number[]) {
    const others = alsoFor.filter(id => id !== sid)
    const moves: Record<number, boolean> = {
      [sid]: names.length === 1 || !hasSetsToDoAnywhere(sid),
      ...Object.fromEntries(others.map(id => [id, !inProgress(id)])),
    }
    const first: Record<number, string> = {}
    const added: string[] = []
    try {
      for (const name of names) {
        const cleaned = name.split(/\s+/).filter(Boolean).join(' ')
        for (const targetId of [sid, ...others]) {
          const updated = await api.post<LiveSession>(`/api/live/sessions/${targetId}/exercises`, { exercise: name })
          applySession(updated)
          const addedName = updated.exercises.find(e => e.exercise === cleaned)?.exercise
            ?? updated.exercises[updated.exercises.length - 1]?.exercise
          if (addedName && !(targetId in first)) first[targetId] = addedName
        }
        added.push(name)
      }
    } catch (e) {
      throw new AddExercisesError(added, e instanceof Error ? e.message : 'Ошибка')
    } finally {
      for (const [targetId, name] of Object.entries(first)) {
        const id = Number(targetId)
        if (moves[id]) setView(id, v => ({ current: name, expanded: v.expanded.includes(name) ? v.expanded : [...v.expanded, name] }))
      }
      resetEditor()
    }
    setSheet(null)
  }

  /** «Убрать упражнение», confirmed: it goes together with its recorded sets. */
  async function removeExercise(exercise: string) {
    setSheet(null)
    const pk = planKey(sid, exercise)
    try {
      const updated = await api.deleteJson<LiveSession>(`/api/live/sessions/${sid}/exercises/${encodeURIComponent(exercise)}`)
      const { [pk]: _gone, ...rest } = plansRef.current
      plansRef.current = rest  // a re-added exercise starts from its last time again
      applySession(updated)
      setView(sid, v => ({ current: v.current === exercise ? null : v.current, expanded: v.expanded.filter(n => n !== exercise) }))
      if (selected?.planKey === pk) resetEditor()
      if (undo?.planKey === pk) hideUndo()
      tg?.HapticFeedback?.notificationOccurred('success')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function finish() {
    setBusy(true)
    setError('')
    try {
      await Promise.all(pending.current.values())
      await api.post('/api/live/finish', {})
      tg?.HapticFeedback?.notificationOccurred('success')
      onFinished()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
      setBusy(false)
      setSheet(null)
    }
  }

  async function deleteWorkout() {
    setBusy(true)
    setError('')
    try {
      await Promise.all(pending.current.values())
      await api.delete('/api/live')
      tg?.HapticFeedback?.notificationOccurred('warning')
      onDeleted()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
      setBusy(false)
      setSheet(null)
    }
  }

  // ── Render ──────────────────────────────────────────────────────────

  const allRows = Object.values(plans).flatMap(p => p.rows)
  const unsaved = allRows.filter(r => r.status === 'failed').length
  const recordedEverywhere = allRows.filter(isDone).length
  const failed = session.exercises
    .map(ex => ({ ex, row: plans[planKey(sid, ex.exercise)]?.rows.find(r => r.status === 'failed') }))
    .find(f => f.row)
  const short = shortNames(session.exercises.map(e => e.exercise))
  const currentEx = currentName ? session.exercises.find(e => e.exercise === currentName) : undefined
  const planOf = (sessionId: number, exercise: string) => plans[planKey(sessionId, exercise)]

  function boardFor(s: LiveSession, i: number) {
    const isOn = i === personIdx
    const v = views[s.session_id] ?? NO_VIEW
    const name = currentOf(s, v, plans)
    const plan = name ? plans[planKey(s.session_id, name)] : undefined
    const ex = name ? s.exercises.find(e => e.exercise === name) : undefined
    const row = isOn ? target : plan ? activeRow(plan) : undefined
    return (
      <Board
        key={s.session_id}
        ex={ex}
        plan={isOn ? (targetPlan ?? plan) : plan}
        target={row}
        weight={isOn ? shownWeight : row?.weight ?? null}
        reps={isOn ? shownReps : row?.reps ?? 0}
        tone={toneOf(s.user.id === meId)}
        label={boardLabel(s)}
        turn={many ? (isOn ? 'ход' : 'ждёт') : null}
        compact={many}
        editing={isOn && selectedRow ? (editingRecorded ? `правка подхода ${targetNumber}` : `подход ${targetNumber} заранее`) : null}
        onClick={many && !isOn ? () => goPerson(i) : undefined}
      />
    )
  }

  // the line above the big button: a set that did not reach the server, an edit, or «Отменить»
  let status: ReactNode = null
  if (failed?.row) {
    const n = setNumber(plans[planKey(sid, failed.ex.exercise)], failed.row)
    status = (
      <div className="lw-status t-c6" role="alert">
        <span className="t-bs" style={{ flex: 1, color: 'var(--danger)' }}>Подход {n} не сохранён</span>
        <button type="button" className="lw-status__btn t-c4" onClick={() => retry(sid, failed.ex.exercise, failed.row!)}>Повторить</button>
      </div>
    )
  } else if (editingRecorded) {
    status = (
      <div className="lw-status t-c6">
        <span className="t-bs" style={{ flex: 1 }}>Правка подхода {targetNumber}</span>
        <button type="button" className="lw-status__btn t-c4" onClick={resetEditor}>Отмена</button>
      </div>
    )
  } else if (undo) {
    status = (
      <div className="lw-status t-c6" role="status">
        <span className="t-bs t-tn" style={{ flex: 1 }}>{undo.label[0].toUpperCase() + undo.label.slice(1)}</span>
        <button type="button" className="lw-status__btn t-c4" onClick={undoLast}>Отменить</button>
      </div>
    )
  }

  let main: ReactNode
  if (editingRecorded) {
    main = (
      <button type="button" className="t-main lw-main" disabled={shownWeight === null} onClick={saveRecordedEdit}>
        Сохранить подход {targetNumber}
      </button>
    )
  } else if (selectedRow) {
    main = <button type="button" className="t-main lw-main" onClick={resetEditor}>Готово</button>
  } else if (target && currentName) {
    main = (
      <button
        type="button"
        className="lw-record t-c6"
        disabled={target.weight === null}
        onClick={() => record(currentName, target)}
      >
        <CheckIcon size={40} />
        <span className="t-h1">Записать подход {targetNumber}</span>
      </button>
    )
  } else if (currentName && currentKey) {
    main = (
      <button type="button" className="t-second lw-main" onClick={() => mutate(currentKey, addRow)}>
        <span className="ic"><PlusIcon size={18} />Ещё подход</span>
      </button>
    )
  } else {
    main = (
      <button type="button" className="t-main lw-main" onClick={() => setSheet({ kind: 'picker' })}>
        <span className="ic"><PlusIcon size={20} />Упражнения</span>
      </button>
    )
  }

  const sheetPlan = sheet && 'exercise' in sheet ? plans[planKey(sid, sheet.exercise)] : undefined
  const sheetRow = sheet?.kind === 'row' ? sheetPlan?.rows.find(r => r.key === sheet.rowKey) : undefined
  const removing = sheet?.kind === 'remove' ? (sheetPlan?.rows.filter(r => r.setId !== null).length ?? 0) : 0
  const started = live.started_at

  return (
    <div className={`t-screen lw${many ? ' lw--two' : ''}`} style={{ '--pc': tone.color } as CSSProperties}>
      <header className="lw-head">
        {!backButton && (
          <button type="button" className="t-ib" aria-label="Свернуть" onClick={onClose}><BackIcon /></button>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-h2 lw-title">{title}</div>
          <div className="t-s t-tn">{elapsed(started, now)} в зале</div>
        </div>
        <button type="button" className="lw-finish t-c4" onClick={() => setSheet({ kind: 'finish' })}>Завершить</button>
      </header>

      <nav className="lw-chips" aria-label="Упражнения">
        <span className="lw-chips__list">
          {session.exercises.map(ex => {
            const plan = plans[planKey(sid, ex.exercise)]
            if (!plan) return null
            const total = plan.rows.filter(r => r.side !== 'L').length
            const done = plan.rows.filter(r => isDone(r) && r.side !== 'L').length
            const complete = total > 0 && plan.rows.every(isDone)
            const isCurrent = ex.exercise === currentName
            return (
              <button
                key={ex.exercise}
                type="button"
                className={`lw-chip t-c4${isCurrent ? ' is-current' : ''}`}
                aria-current={isCurrent ? 'true' : undefined}
                aria-label={`${ex.exercise} ${done}/${total}`}
                onClick={() => goExercise(ex.exercise)}
              >
                {short[ex.exercise]} <span style={complete && !isCurrent ? { color: 'var(--green)' } : undefined}>{done}/{total}</span>
              </button>
            )
          })}
        </span>
        <button type="button" className="lw-chip lw-chip--plan t-c4" aria-label="Весь план" onClick={() => setPlanOpen(true)}>План</button>
      </nav>

      {error && (
        <p className="t-err lw-error" role="alert" onClick={() => setError('')}>{error}</p>
      )}

      <div className={`lw-boards${many ? '' : ' lw-boards--one'}`}>
        {many ? live.sessions.map(boardFor) : boardFor(session, personIdx)}
      </div>

      <div className={`lw-modes${many ? ' lw-modes--two' : ''}`}>
        <button
          type="button"
          className="lw-mode t-c4"
          aria-pressed={!!targetPlan?.sides}
          disabled={!targetKey || !targetPlan}
          onClick={() => targetKey && mutate(targetKey, p => setSides(p, !p.sides))}
        >
          <span className="plm" aria-hidden="true"><span>п</span><span>л</span></span>по сторонам
        </button>
        {many && (
          <button type="button" className="lw-mode t-c4" aria-pressed={alternate} onClick={() => setAlternate(a => !a)}>
            <SwapIcon size={16} />по очереди
          </button>
        )}
      </div>

      <div className="lw-steps">
        <div className="lw-steps__row">
          {WEIGHT_STEPS.map(d => (
            <button key={d} type="button" className="lw-step t-c4" aria-label={`Вес ${stepLabel(d)}`} disabled={!target} onClick={() => changeWeight((shownWeight ?? 0) + d)}>
              {stepLabel(d)}
            </button>
          ))}
          <button
            type="button"
            className="lw-step t-c4"
            style={{ color: 'var(--accent)' }}
            aria-label="Ввести вес"
            disabled={!target}
            onClick={() => { setWeightText(shownWeight === null ? '' : formatNumber(shownWeight)); setSheet({ kind: 'weight' }) }}
          >кг…</button>
        </div>
        <div className="lw-steps__row">
          <button type="button" className="lw-step t-c4" aria-label="Повторы −1" disabled={!target} onClick={() => changeReps(shownReps - 1)}>−1</button>
          <button type="button" className="lw-step t-c4" aria-label="Повторы +1" disabled={!target} onClick={() => changeReps(shownReps + 1)}>+1</button>
          <button
            type="button"
            className="lw-step lw-step--marks t-c4"
            disabled={!currentEx}
            onClick={() => setSheet({ kind: 'marks' })}
          >пометки</button>
        </div>
      </div>

      <div className="lw-foot">
        {status}
        {main}
      </div>

      {planOpen && (
        <PlanSheet
          sessions={live.sessions}
          personIdx={personIdx}
          meId={meId}
          labelOf={labelOf}
          planOf={name => plans[planKey(sid, name)]}
          expanded={view.expanded}
          current={currentName}
          currentRowKey={target?.key ?? null}
          onPerson={goPerson}
          onToggle={toggleExercise}
          onTapRow={tapRow}
          onLongPressRow={(name, row) => { tg?.HapticFeedback?.selectionChanged(); setSheet({ kind: 'row', exercise: name, rowKey: row.key }) }}
          onRemove={name => setSheet({ kind: 'remove', exercise: name })}
          onAddRow={name => mutate(planKey(sid, name), addRow)}
          onAddExercises={() => setSheet({ kind: 'picker' })}
          onMove={names => moveExercises(sid, names)}
          onClose={() => setPlanOpen(false)}
        />
      )}

      {sheet?.kind === 'row' && sheetRow && sheetPlan && (
        <Sheet title={`Подход ${setNumber(sheetPlan, sheetRow)}`} onClose={() => setSheet(null)}>
          <button
            type="button"
            className="t-second"
            disabled={sheetRow.status === 'saving' || sheetRow.status === 'failed'}
            onClick={() => toggleRowWarmup(sheet.exercise, sheetRow)}
          >{sheetRow.warmup ? 'Не разминка' : 'Разминка'}</button>
          <button
            type="button"
            className="t-second"
            style={{ color: 'var(--danger)' }}
            disabled={sheetRow.status === 'saving'}
            onClick={() => deleteRow(sheet.exercise, sheetRow, setNumber(sheetPlan, sheetRow))}
          >Удалить</button>
        </Sheet>
      )}

      {sheet?.kind === 'remove' && (
        <Sheet title={`Убрать «${sheet.exercise}» из тренировки?`} onClose={() => setSheet(null)} noClose>
          {removing > 0 && <p className="t-err">Записанные подходы ({removing}) тоже удалятся</p>}
          <button type="button" className="t-second" style={{ color: 'var(--danger)' }} onClick={() => removeExercise(sheet.exercise)}>
            Убрать
          </button>
          <button type="button" className="t-second" onClick={() => setSheet(null)}>Отмена</button>
        </Sheet>
      )}

      {sheet?.kind === 'picker' && (
        <PickerFor
          session={session}
          meId={meId}
          label={many ? labelOf(session) : null}
          tone={tone}
          dictionary={dictionary}
          others={live.sessions
            .filter(s => s.session_id !== sid)
            .map(s => ({ sessionId: s.session_id, label: s.user.id === meId ? 'я' : s.user.first_name }))}
          onAdd={addExercises}
          onClose={() => setSheet(null)}
          onDictionaryChange={setDictionary}
        />
      )}

      {sheet?.kind === 'marks' && currentEx && (
        <MarksSheet
          exercise={currentEx.exercise}
          setLabel={target && targetKey === currentKey ? `подход ${targetNumber}` : null}
          initial={{ warmup: target?.warmup ?? false, effort: currentEx.effort, note: currentEx.note }}
          onSave={saveMarks}
          onClose={() => setSheet(null)}
        />
      )}

      {sheet?.kind === 'weight' && (
        <Sheet title="Вес, кг" onClose={() => setSheet(null)}>
          <input
            className="t-field lw-weight-input"
            inputMode="decimal"
            aria-label="Вес, кг"
            value={weightText}
            autoFocus
            onChange={e => setWeightText(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter') return
              const value = parseNumber(weightText)
              if (value !== null) { changeWeight(value); setSheet(null) }
            }}
          />
          <button
            type="button"
            className="t-main"
            disabled={parseNumber(weightText) === null}
            onClick={() => { changeWeight(parseNumber(weightText)!); setSheet(null) }}
          >Готово</button>
        </Sheet>
      )}

      {sheet?.kind === 'finish' && (
        <FinishSheet
          sessions={live.sessions}
          meId={meId}
          planOf={planOf}
          labelOf={s => (many ? labelOf(s) : null)}
          subtitle={`${title} · ${dayMonth(mskDate(started))} · ${mskTime(started)} – ${mskTime(new Date(now).toISOString())}`}
          unsaved={unsaved}
          busy={busy}
          onFinish={finish}
          onBack={() => setSheet(null)}
          onDelete={() => setSheet({ kind: 'delete' })}
        />
      )}

      {sheet?.kind === 'delete' && (
        <Sheet title="Удалить тренировку целиком?" onClose={() => setSheet(null)} noClose>
          {recordedEverywhere > 0 && (
            <p className="t-err">Записанные подходы ({recordedEverywhere}) удалятся у всех участников</p>
          )}
          <button type="button" className="t-second" style={{ color: 'var(--danger)' }} disabled={busy} onClick={deleteWorkout}>
            {busy ? 'Удаляю…' : 'Удалить'}
          </button>
          <button type="button" className="t-second" onClick={() => setSheet(null)}>Отмена</button>
        </Sheet>
      )}
    </div>
  )
}

/** The window of exercises for one person, with their «прошлый раз» on every row. */
function PickerFor({
  session, meId, label, tone, dictionary, others, onAdd, onClose, onDictionaryChange,
}: {
  session: LiveSession
  meId: number
  label: string | null
  tone: PersonTone
  dictionary: ExerciseDictionary | null
  others: { sessionId: number; label: string }[]
  onAdd: (names: string[], alsoFor: number[]) => Promise<void>
  onClose: () => void
  onDictionaryChange: (d: ExerciseDictionary) => void
}) {
  const tops = useLastTops(session.user.id, meId)
  return (
    <ExercisePicker
      dictionary={dictionary}
      taken={session.exercises.map(e => e.exercise)}
      tops={tops}
      who={label ? { label, color: tone.color } : null}
      others={others}
      onAdd={onAdd}
      onClose={onClose}
      onDictionaryChange={onDictionaryChange}
    />
  )
}
