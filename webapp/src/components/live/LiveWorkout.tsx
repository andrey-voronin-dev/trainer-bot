import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { api } from '../../api/client'
import type {
  Effort, ExerciseDictionary, LiveExercise, LiveSession, LiveSet, LiveWorkout as Live, NewSetRequest,
} from '../../api/types'
import {
  activeRow, addRow, initialPlan, isRecorded, markFailed, markSaved, markSending, markUndone,
  removeRow, rowAsSet, setPerSide, setReps, setSides, setWeight, toggleWarmup,
  type ExercisePlan, type Row,
} from '../../lib/liveRows'
import { plural } from '../../lib/plural'
import { EFFORT_LABELS, formatNumber, formatSets } from '../../lib/sets'
import { confirmAction, tg } from '../../lib/telegram'
import { dayMonth, mskShortDate } from '../../lib/time'
import { BackIcon, CheckIcon, ChevronIcon, GripIcon, PlusIcon, SwapIcon, TrashIcon } from '../Icons'
import ExercisePicker, { AddExercisesError } from './ExercisePicker'
import NumberField from './NumberField'
import SetRow from './SetRow'
import Sheet from './Sheet'
import { useDragReorder } from './useDragReorder'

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

/** What one person's list looks like: the exercise being done and the ones unfolded. */
interface PersonView {
  current: string | null
  expanded: string[]
}

const NO_VIEW: PersonView = { current: null, expanded: [] }

function hasSetsToDo(plans: Plans, sessionId: number, exercise: string): boolean {
  const plan = plans[planKey(sessionId, exercise)]
  return !!plan && !!activeRow(plan)
}

/** On opening: the first exercise with sets still to do is unfolded, the rest are folded. */
function initialView(s: LiveSession, plans: Plans): PersonView {
  const first = s.exercises.find(e => hasSetsToDo(plans, s.session_id, e.exercise))
  return first ? { current: first.exercise, expanded: [first.exercise] } : NO_VIEW
}

/** The exercise whose first unrecorded row gets ✓ and the dock: the current one if it is
 *  unfolded and has sets to do, otherwise the first unfolded exercise that has. */
function activeExerciseOf(s: LiveSession, view: PersonView, plans: Plans): string | null {
  const usable = (name: string | null): name is string =>
    !!name && view.expanded.includes(name) && hasSetsToDo(plans, s.session_id, name)
  if (usable(view.current)) return view.current
  return s.exercises.map(e => e.exercise).find(usable) ?? null
}

/** After the last planned set of `done`: the next exercise with sets to do — after it first,
 *  then from the top. */
function nextToDo(s: LiveSession, done: string, plans: Plans): string | null {
  const names = s.exercises.map(e => e.exercise)
  const at = names.indexOf(done)
  const order = [...names.slice(at + 1), ...names.slice(0, Math.max(0, at))]
  return order.find(name => hasSetsToDo(plans, s.session_id, name)) ?? null
}

interface Undo {
  planKey: string
  rowKey: string
  label: string
  personIdx: number
  sessionId: number
  view: PersonView  // the list as it was before ✓ folded or unfolded anything
}

/** Moving exercises: the order is on the screen at once and goes to the server when the finger
 *  is lifted. One request per person at a time; a move made meanwhile waits and only the last
 *  one is sent. `confirmed` is the order the server has, to go back to on an error. */
interface OrderSync {
  inFlight: boolean
  queued: string[] | null
  confirmed: string[]
}

interface Selection {
  planKey: string
  rowKey: string
}

type SheetState =
  | null
  | { kind: 'row'; exercise: string; rowKey: string }
  | { kind: 'note'; exercise: string }
  | { kind: 'remove'; exercise: string }
  | { kind: 'picker' }
  | { kind: 'finish' }
  | { kind: 'delete' }

/** In a joint workout each participant has a colour: their tab, the frame of the exercise and
 *  of the active row, the numbers in the dock — so a set does not go to the wrong person.
 *  The first is amber (you), everyone else blue: people have no colours of their own. */
export const personColor = (i: number) => (i === 0 ? '#FFB23F' : '#4FD1FF')

const WEIGHT_STEPS = [-2.5, -0.5, 0.5, 2.5]
const stepLabel = (d: number) => (d < 0 ? '−' : '+') + formatNumber(Math.abs(d))

const isDone = (r: Row) => r.status === 'saved' || r.status === 'saving'

/** The workout in progress, set by set: every exercise of the current person in a list, each
 *  folds. Everything recorded is on the server at once; only planned rows, unsent edits and
 *  what is unfolded live here, so closing the app loses no sets. */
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
  const [noteText, setNoteText] = useState('')
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const orders = useRef(new Map<number, OrderSync>())

  useEffect(() => {
    api.get<ExerciseDictionary>('/api/exercises').then(setDictionary).catch(() => {})
    return () => { if (undoTimer.current !== null) window.clearTimeout(undoTimer.current) }
  }, [])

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
  const activeName = activeExerciseOf(session, view, plans)
  const activeKey = activeName ? planKey(sid, activeName) : null
  const active = activeKey ? activeRow(plans[activeKey]) : undefined
  const selectedRow = selected ? plans[selected.planKey]?.rows.find(r => r.key === selected.rowKey) : undefined
  const target = selectedRow ?? active
  const targetKey = selectedRow ? selected!.planKey : activeKey
  const targetPlan = targetKey ? plans[targetKey] : undefined
  const targetNumber = targetPlan && target ? targetPlan.rows.indexOf(target) + 1 : 0
  const editingRecorded = !!target && isRecorded(target)
  const shownWeight = editingRecorded && draft ? draft.weight : target?.weight ?? null
  const shownReps = editingRecorded && draft ? draft.reps : target?.reps ?? 0
  const many = live.sessions.length > 1
  const personName = (s: LiveSession) => (s.user.id === meId ? 'Я' : s.user.first_name)

  // After ✓ the next row may be below the fold (or in the next exercise): bring it up.
  useEffect(() => {
    document.querySelector('.live [aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [active?.key, personIdx])

  const title = useMemo(() => {
    const groups: string[] = []
    for (const ex of session.exercises) {
      const group = dictionary?.exercises.find(d => d.name === ex.exercise)?.group
      if (group && !groups.includes(group)) groups.push(group)
    }
    const text = groups.slice(0, 2).join(', ') || 'Тренировка'
    return text[0].toUpperCase() + text.slice(1)
  }, [session, dictionary])

  function resetEditor() {
    setSelected(null)
    setDraft(null)
  }

  function goPerson(i: number) {
    setPersonIdx(i)
    resetEditor()
  }

  /** A tap on the header folds or unfolds the exercise; unfolding makes it the current one. */
  function toggleExercise(name: string) {
    const open = (viewsRef.current[sid] ?? NO_VIEW).expanded.includes(name)
    setView(sid, v => (open
      ? { ...v, expanded: v.expanded.filter(n => n !== name) }
      : { current: name, expanded: [...v.expanded, name] }))
    if (open && selected?.planKey === planKey(sid, name)) resetEditor()
  }

  // ── Order ───────────────────────────────────────────────────────────

  /** The exercises of a session in this order on the screen; rows, marks and what is unfolded stay. */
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

  /** A move of the open tab's list: on the screen now, to the server after; any exercise may
   *  move, with recorded sets too. On an error the order the server has comes back. */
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

  const reorder = useDragReorder({
    keys: session.exercises.map(e => e.exercise),
    onMove: names => moveExercises(sid, names),
    visibleArea: () => ({
      top: document.querySelector('.live__top')?.getBoundingClientRect().bottom ?? 0,
      bottom: document.querySelector('.live-dock')?.getBoundingClientRect().top ?? window.innerHeight,
    }),
  })

  // ── Recording ───────────────────────────────────────────────────────

  function send(sessionId: number, exerciseName: string, pk: string, row: Row): Promise<LiveSet | null> {
    const body: NewSetRequest = {
      client_uid: row.uid, exercise: exerciseName, set_no: row.setNo!, weight_kg: row.weight!,
      per_side: row.perSide, reps: row.reps, side: row.side, warmup: row.warmup,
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
    tg?.HapticFeedback?.impactOccurred('medium')
    showUndo({
      planKey: pk, rowKey: row.key, personIdx, sessionId: sid, view: before,
      label: `${many ? `${personName(session)}: п` : 'П'}одход ${updated.rows.indexOf(sending) + 1} записан`,
    })
    resetEditor()
    if (activeRow(updated)) {
      setView(sid, v => ({ ...v, current: exercise }))
    } else {
      // The last planned set: fold the exercise, unfold the next one with sets to do.
      const next = nextToDo(session, exercise, plansRef.current)
      setView(sid, v => ({
        current: next ?? exercise,
        expanded: [...v.expanded.filter(n => n !== exercise && n !== next), ...(next ? [next] : [])],
      }))
    }
    if (alternate && many) setPersonIdx((personIdx + 1) % live.sessions.length)
    void send(sid, exercise, pk, sending)
  }

  function retry(exercise: string, row: Row) {
    const pk = planKey(sid, exercise)
    const again = mutate(pk, p => ({
      ...p, rows: p.rows.map(r => (r.key === row.key ? { ...r, status: 'saving' as const } : r)),
    })).rows.find(r => r.key === row.key)!
    void send(sid, exercise, pk, again)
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

  function tapRow(exercise: string, row: Row) {
    if (row.status === 'failed') { retry(exercise, row); return }
    if (row.status === 'saving') return
    const pk = planKey(sid, exercise)
    setView(sid, v => ({ ...v, current: exercise }))
    const first = activeRow(plansRef.current[pk])
    if (row.key === first?.key || (selected?.planKey === pk && selected.rowKey === row.key)) { resetEditor(); return }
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
      await api.patch<LiveSet>(`/api/live/sets/${target.setId}`, { weight_kg: draft.weight, reps: draft.reps })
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
      const text = formatSets([rowAsSet(row)])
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

  function hasActiveExercise(sessionId: number): boolean {
    const s = liveRef.current.sessions.find(x => x.session_id === sessionId)
    return !!s && activeExerciseOf(s, viewsRef.current[sessionId] ?? NO_VIEW, plansRef.current) !== null
  }

  /** Whether the person has any planned set left anywhere in their list (an empty workout has none). */
  function hasSetsToDoAnywhere(sessionId: number): boolean {
    const s = liveRef.current.sessions.find(x => x.session_id === sessionId)
    return !!s && s.exercises.some(e => hasSetsToDo(plansRef.current, sessionId, e.exercise))
  }

  /** «Добавить N»: the marked exercises, in the order they were tapped, go to the end of the
   *  current person's list and of those ticked «И <имя> тоже»; each gets rows from their own
   *  last time. Who moves is decided before anything is added:
   *  - one exercise: the current person moves to it;
   *  - several: the current person moves to the first only with no planned set left
   *    anywhere (an empty workout too), otherwise the new ones wait at the end, folded;
   *  - somebody else moves to the first only when nothing is in progress for them.
   *  Requests go one by one (the database takes one writer at a time); if one fails, what
   *  went in stays and AddExercisesError says which. */
  async function addExercises(names: string[], alsoFor: number[]) {
    const others = alsoFor.filter(id => id !== sid)
    const moves: Record<number, boolean> = {
      [sid]: names.length === 1 || !hasSetsToDoAnywhere(sid),
      ...Object.fromEntries(others.map(id => [id, !hasActiveExercise(id)])),
    }
    const first: Record<number, string> = {}
    const added: string[] = []
    try {
      for (const name of names) {
        const cleaned = name.split(/\s+/).filter(Boolean).join(' ')
        for (const target of [sid, ...others]) {
          const updated = await api.post<LiveSession>(`/api/live/sessions/${target}/exercises`, { exercise: name })
          applySession(updated)
          const addedName = updated.exercises.find(e => e.exercise === cleaned)?.exercise
            ?? updated.exercises[updated.exercises.length - 1]?.exercise
          if (addedName && !(target in first)) first[target] = addedName
        }
        added.push(name)
      }
    } catch (e) {
      throw new AddExercisesError(added, e instanceof Error ? e.message : 'Ошибка')
    } finally {
      for (const [target, name] of Object.entries(first)) {
        const id = Number(target)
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

  function renderExercise(ex: LiveExercise) {
    const name = ex.exercise
    const pk = planKey(sid, name)
    const plan = plans[pk]
    if (!plan) return null
    const open = view.expanded.includes(name)
    const recorded = plan.rows.filter(isDone)
    const done = plan.rows.length > 0 && recorded.length === plan.rows.length
    const failed = plan.rows.some(r => r.status === 'failed')
    const first = activeRow(plan)
    const cls = ['ex']
    if (open) cls.push('ex--open')
    if (name === activeName) cls.push('ex--active')
    if (done) cls.push('ex--done')
    if (reorder.dragging === name) cls.push('ex--dragging')
    return (
      <section key={name} className={cls.join(' ')} {...reorder.itemProps(name)}>
        <div className="ex__head">
          <button type="button" className="ex__toggle" aria-expanded={open} onClick={() => toggleExercise(name)}>
            <span className="ex__title">
              <span className="ex__name">{name}</span>
              <span className="ex__meta">
                <span className="ex__count">{recorded.length}/{plan.rows.length}</span>
                {recorded.length > 0 && <span className="ex__summary">{formatSets(recorded.map(rowAsSet))}</span>}
                {failed && <span className="ex__failed">не сохранено</span>}
              </span>
            </span>
            {done && <span className="ex__done" role="img" aria-label="всё записано"><CheckIcon size={22} /></span>}
            <span className="ex__chevron"><ChevronIcon open={open} /></span>
          </button>
          {open && (
            <button
              type="button"
              className="ex__remove"
              aria-label="Убрать упражнение"
              onClick={() => setSheet({ kind: 'remove', exercise: name })}
            ><TrashIcon size={20} /></button>
          )}
          <button className="ex__drag" aria-label="Переместить упражнение" {...reorder.handleProps(name)}>
            <GripIcon />
          </button>
        </div>

        {open && (
          <div className="ex__body">
            <p className="live__last">
              {ex.last ? `прошлый раз ${dayMonth(ex.last.date)}: ${formatSets(ex.last.sets)}` : 'впервые — введи вес'}
            </p>
            <div className="live-toggles">
              <button
                type="button"
                className={`live-toggle${plan.perSide ? ' is-on' : ''}`}
                aria-pressed={plan.perSide}
                onClick={() => mutate(pk, p => setPerSide(p, !p.perSide))}
              >вес на сторону</button>
              <button
                type="button"
                className={`live-toggle${plan.sides ? ' is-on' : ''}`}
                aria-pressed={plan.sides}
                onClick={() => mutate(pk, p => setSides(p, !p.sides))}
              >по сторонам П/Л</button>
            </div>

            <ol className="set-list" aria-label={`Подходы: ${name}`}>
              {plan.rows.map((row, i) => (
                <SetRow
                  key={row.key}
                  row={row}
                  number={i + 1}
                  active={name === activeName && row.key === first?.key}
                  selected={selected?.planKey === pk && selected.rowKey === row.key}
                  onCheck={() => record(name, row)}
                  onTap={() => tapRow(name, row)}
                  onLongPress={() => { tg?.HapticFeedback?.selectionChanged(); setSheet({ kind: 'row', exercise: name, rowKey: row.key }) }}
                />
              ))}
            </ol>
            <button type="button" className="live-add-set" onClick={() => mutate(pk, addRow)}><span className="ic"><PlusIcon size={16} />подход</span></button>

            <div className="live-marks">
              {(Object.keys(EFFORT_LABELS) as Effort[]).map(effort => (
                <button
                  key={effort}
                  type="button"
                  className={`live-chip-btn${ex.effort === effort ? ' is-on' : ''}`}
                  aria-pressed={ex.effort === effort}
                  onClick={() => markExercise(name, { effort: ex.effort === effort ? null : effort })}
                >{EFFORT_LABELS[effort]}</button>
              ))}
              <button
                type="button"
                className={`live-chip-btn${ex.note ? ' is-on' : ''}`}
                onClick={() => { setNoteText(ex.note ?? ''); setSheet({ kind: 'note', exercise: name }) }}
              >заметка</button>
            </div>
            {ex.note && <p className="live__note">{ex.note}</p>}
          </div>
        )}
      </section>
    )
  }

  const sheetPlan = sheet && 'exercise' in sheet ? plans[planKey(sid, sheet.exercise)] : undefined
  const sheetRow = sheet?.kind === 'row' ? sheetPlan?.rows.find(r => r.key === sheet.rowKey) : undefined
  const removing = sheet?.kind === 'remove' ? (sheetPlan?.rows.filter(r => r.setId !== null).length ?? 0) : 0

  return (
    <div
      className={`live${many ? ' live--person' : ''}`}
      style={{ '--person': personColor(personIdx) } as CSSProperties}
    >
      <header className="live__top">
        <button type="button" className="live-icon-btn" aria-label="Свернуть" onClick={onClose}><BackIcon /></button>
        <div className="live__title">
          <strong>{title}</strong>
          <span> · {mskShortDate(live.started_at)}</span>
        </div>
        <button type="button" className="live-finish-btn" onClick={() => setSheet({ kind: 'finish' })}>Завершить</button>
      </header>

      {many && (
        <div className="live__people">
          {live.sessions.map((s, i) => (
            <button
              key={s.session_id}
              type="button"
              className={`live-chip-btn live-chip-btn--person${i === personIdx ? ' is-on' : ''}`}
              style={{ '--chip': personColor(i) } as CSSProperties}
              aria-pressed={i === personIdx}
              onClick={() => goPerson(i)}
            >{personName(s)}</button>
          ))}
          <button
            type="button"
            className={`live-chip-btn live-chip-btn--switch${alternate ? ' is-on' : ''}`}
            aria-pressed={alternate}
            onClick={() => setAlternate(a => !a)}
          ><span className="ic"><SwapIcon size={16} />по очереди</span></button>
        </div>
      )}

      {error && (
        <p className="form-error live__error" role="alert" onClick={() => setError('')}>{error}</p>
      )}
      <p className="sr-only" aria-live="polite">{reorder.announcement}</p>

      {session.exercises.length > 0 ? (
        <div className={`ex-list${reorder.dragging ? ' ex-list--dragging' : ''}`}>{session.exercises.map(renderExercise)}</div>
      ) : (
        <div className="live-empty">
          <p>{many ? `У ${personName(session) === 'Я' ? 'тебя' : personName(session)} пока нет упражнений` : 'Упражнений пока нет'}</p>
          <button type="button" className="btn btn-primary live-big" onClick={() => setSheet({ kind: 'picker' })}>
            <span className="ic"><PlusIcon size={18} />Добавить упражнение</span>
          </button>
        </div>
      )}

      {/* Everything used between sets sits at the bottom, under the thumb. */}
      <div className="live-dock">
        {undo && (
          <div className="live-undo" role="status">
            <span>{undo.label}</span>
            <button type="button" onClick={undoLast}>Отменить</button>
          </div>
        )}
        {target && (
          <div className={`set-editor${editingRecorded ? ' set-editor--recorded' : ''}`}>
            {selectedRow && (
              <div className="set-editor__head">
                <span>
                  {editingRecorded ? `Правка подхода ${targetNumber}` : `Подход ${targetNumber}`}
                  {target.side && ` · ${target.side === 'R' ? 'П' : 'Л'}`}
                  {target.warmup && ' · разминка'}
                </span>
                {editingRecorded ? (
                  <>
                    <button type="button" className="set-editor__btn" onClick={resetEditor}>Отмена</button>
                    <button
                      type="button"
                      className="set-editor__btn set-editor__btn--save"
                      onClick={saveRecordedEdit}
                      disabled={shownWeight === null}
                    >Сохранить</button>
                  </>
                ) : (
                  <button type="button" className="set-editor__btn" onClick={resetEditor}>Готово</button>
                )}
              </div>
            )}
            <div className="stepper stepper--weight">
              {WEIGHT_STEPS.slice(0, 2).map(d => (
                <button key={d} type="button" aria-label={`Вес ${stepLabel(d)}`} onClick={() => changeWeight((shownWeight ?? 0) + d)}>
                  {stepLabel(d)}
                </button>
              ))}
              <NumberField
                label="Вес, кг"
                value={shownWeight}
                decimal
                caption={target.perSide && shownWeight !== null ? `= ${formatNumber(shownWeight * 2)} кг всего` : 'кг'}
                onCommit={changeWeight}
              />
              {WEIGHT_STEPS.slice(2).map(d => (
                <button key={d} type="button" aria-label={`Вес ${stepLabel(d)}`} onClick={() => changeWeight((shownWeight ?? 0) + d)}>
                  {stepLabel(d)}
                </button>
              ))}
            </div>
            <div className="stepper stepper--reps">
              <button type="button" aria-label="Повторы −1" onClick={() => changeReps(shownReps - 1)}>−1</button>
              <NumberField label="Повторы" value={shownReps} caption="повторы" onCommit={changeReps} />
              <button type="button" aria-label="Повторы +1" onClick={() => changeReps(shownReps + 1)}>+1</button>
            </div>
          </div>
        )}
        <button type="button" className="live-dock__add" onClick={() => setSheet({ kind: 'picker' })}><span className="ic"><PlusIcon size={16} />упражнение</span></button>
      </div>

      {sheet?.kind === 'row' && sheetRow && sheetPlan && (
        <Sheet title={`Подход ${sheetPlan.rows.indexOf(sheetRow) + 1}`} onClose={() => setSheet(null)}>
          <button
            type="button"
            className="btn btn-secondary live-big"
            disabled={sheetRow.status === 'saving' || sheetRow.status === 'failed'}
            onClick={() => toggleRowWarmup(sheet.exercise, sheetRow)}
          >{sheetRow.warmup ? 'Не разминка' : 'Разминка'}</button>
          <button
            type="button"
            className="btn btn-secondary live-big live-danger"
            disabled={sheetRow.status === 'saving'}
            onClick={() => deleteRow(sheet.exercise, sheetRow, sheetPlan.rows.indexOf(sheetRow) + 1)}
          >Удалить</button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setSheet(null)}>Отмена</button>
        </Sheet>
      )}

      {sheet?.kind === 'note' && (
        <Sheet title={`Заметка: ${sheet.exercise}`} onClose={() => setSheet(null)}>
          <textarea
            className="form-input live-note-input"
            aria-label="Заметка"
            value={noteText}
            maxLength={512}
            autoFocus
            onChange={e => setNoteText(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary live-big"
            onClick={() => { setSheet(null); markExercise(sheet.exercise, { note: noteText.trim() || null }) }}
          >Сохранить</button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setSheet(null)}>Отмена</button>
        </Sheet>
      )}

      {sheet?.kind === 'remove' && (
        <Sheet title={`Убрать «${sheet.exercise}» из тренировки?`} onClose={() => setSheet(null)}>
          {removing > 0 && (
            <p className="sheet__warning">
              Записанные подходы ({removing}) тоже удалятся
            </p>
          )}
          <button type="button" className="btn btn-secondary live-big live-danger" onClick={() => removeExercise(sheet.exercise)}>
            Убрать
          </button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setSheet(null)}>Отмена</button>
        </Sheet>
      )}

      {sheet?.kind === 'picker' && (
        <ExercisePicker
          dictionary={dictionary}
          taken={session.exercises.map(e => e.exercise)}
          others={live.sessions
            .filter(s => s.session_id !== sid)
            .map(s => ({ sessionId: s.session_id, label: s.user.id === meId ? 'я' : s.user.first_name }))}
          onAdd={addExercises}
          onClose={() => setSheet(null)}
          onDictionaryChange={setDictionary}
        />
      )}

      {sheet?.kind === 'finish' && (
        <Sheet title="Завершить тренировку?" onClose={() => setSheet(null)}>
          {live.sessions.map(s => {
            const done = s.exercises
              .map(ex => ({
                name: ex.exercise,
                sets: (plans[planKey(s.session_id, ex.exercise)]?.rows ?? []).filter(r => r.status === 'saved'),
              }))
              .filter(ex => ex.sets.length > 0)
            const total = done.reduce((n, ex) => n + ex.sets.length, 0)
            return (
              <div key={s.session_id} className="finish-person">
                <div className="finish-person__head">
                  <strong>{s.user.id === meId ? 'Я' : s.user.first_name}</strong>
                  <span>
                    {done.length} {plural(done.length, ['упражнение', 'упражнения', 'упражнений'])} ·{' '}
                    {total} {plural(total, ['подход', 'подхода', 'подходов'])}
                  </span>
                </div>
                {done.length === 0 ? (
                  <p className="hint">Нет ни одного подхода — эта тренировка не сохранится.</p>
                ) : (
                  <ul>
                    {done.map(ex => (
                      <li key={ex.name}><span>{ex.name}</span><em>{formatSets(ex.sets.map(rowAsSet))}</em></li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
          {unsaved > 0 && (
            <p className="form-error">
              {unsaved} {plural(unsaved, ['подход', 'подхода', 'подходов'])} не {unsaved === 1 ? 'сохранён' : 'сохранены'} —
              вернись и нажми «повторить» на строке.
            </p>
          )}
          <button type="button" className="btn btn-primary live-big live-finish-confirm" disabled={busy} onClick={finish}>
            {busy ? 'Завершаю…' : 'Завершить'}
          </button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setSheet(null)}>Продолжить тренировку</button>
          <button type="button" className="live-text-danger" disabled={busy} onClick={() => setSheet({ kind: 'delete' })}>
            Удалить тренировку
          </button>
        </Sheet>
      )}

      {sheet?.kind === 'delete' && (
        <Sheet title="Удалить тренировку целиком?" onClose={() => setSheet(null)}>
          {recordedEverywhere > 0 && (
            <p className="sheet__warning">
              Записанные подходы ({recordedEverywhere}) удалятся у всех участников
            </p>
          )}
          <button type="button" className="btn btn-secondary live-big live-danger" disabled={busy} onClick={deleteWorkout}>
            {busy ? 'Удаляю…' : 'Удалить'}
          </button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setSheet(null)}>Отмена</button>
        </Sheet>
      )}
    </div>
  )
}
