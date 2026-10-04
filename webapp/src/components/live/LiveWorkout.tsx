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
import ExercisePicker from './ExercisePicker'
import NumberField from './NumberField'
import SetRow from './SetRow'
import Sheet from './Sheet'

interface Props {
  initial: Live
  meId: number
  onClose: () => void
  onFinished: () => void
}

export const UNDO_MS = 3000

const planKey = (sessionId: number, exercise: string) => `${sessionId}\u0000${exercise}`

/** Plans for exercises that do not have one yet; existing plans (with unsent edits) stay. */
function withPlans(live: Live, existing: Record<string, ExercisePlan> = {}): Record<string, ExercisePlan> {
  const plans = { ...existing }
  for (const s of live.sessions) {
    for (const ex of s.exercises) {
      const key = planKey(s.session_id, ex.exercise)
      if (!plans[key]) plans[key] = initialPlan(ex)
    }
  }
  return plans
}

/** Where a reopened workout continues: the last exercise that already has sets. */
function resumeIndex(s: LiveSession): number {
  return s.exercises.reduce((at, ex, i) => (ex.sets.length > 0 ? i : at), 0)
}

interface Undo {
  planKey: string
  rowKey: string
  label: string
  personIdx: number
  exerciseIdx: Record<number, number>
}

type SheetState = null | { kind: 'row'; rowKey: string } | { kind: 'note' } | { kind: 'picker' } | { kind: 'finish' }

/** In a joint workout each participant has a colour: their tab, the frame of the exercise and
 *  of the active row, the numbers in the dock — so a set does not go to the wrong person. */
export const PERSON_COLORS = ['#f59a3d', '#2aa8ff', '#c084fc', '#f472b6', '#2dd4bf']
const personColor = (i: number) => PERSON_COLORS[i % PERSON_COLORS.length]

const WEIGHT_STEPS = [-2.5, -0.5, 0.5, 2.5]
const stepLabel = (d: number) => (d < 0 ? '−' : '+') + formatNumber(Math.abs(d))

/** The workout in progress, set by set. Everything recorded is on the server at once;
 *  only planned rows and unsent edits live here, so closing the app loses no sets. */
export default function LiveWorkout({ initial, meId, onClose, onFinished }: Props) {
  const [live, setLive] = useState(initial)
  const liveRef = useRef(initial)
  const plansRef = useRef(withPlans(initial))
  const [plans, setPlans] = useState(plansRef.current)
  const [personIdx, setPersonIdx] = useState(() => Math.max(0, initial.sessions.findIndex(s => s.user.id === meId)))
  const [exerciseIdx, setExerciseIdx] = useState<Record<number, number>>(
    () => Object.fromEntries(initial.sessions.map(s => [s.session_id, resumeIndex(s)])),
  )
  const [alternate, setAlternate] = useState(initial.sessions.length > 1)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ weight: number | null; reps: number } | null>(null)
  const [undo, setUndo] = useState<Undo | null>(null)
  const undoTimer = useRef<number | null>(null)
  const pending = useRef(new Map<string, Promise<LiveSet | null>>())
  const [sheet, setSheet] = useState<SheetState>(null)
  const [noteText, setNoteText] = useState('')
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(null)
  const [error, setError] = useState('')
  const [finishing, setFinishing] = useState(false)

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
  const exIdx = Math.min(exerciseIdx[sid] ?? 0, Math.max(0, session.exercises.length - 1))
  const exercise: LiveExercise | undefined = session.exercises[exIdx]
  const key = exercise ? planKey(sid, exercise.exercise) : ''
  const plan = exercise ? plans[key] : undefined
  const active = plan ? activeRow(plan) : undefined
  const selected = plan?.rows.find(r => r.key === selectedKey)
  const target = selected ?? active
  const targetNumber = plan && target ? plan.rows.indexOf(target) + 1 : 0
  const editingRecorded = !!target && isRecorded(target)
  const shownWeight = editingRecorded && draft ? draft.weight : target?.weight ?? null
  const shownReps = editingRecorded && draft ? draft.reps : target?.reps ?? 0
  const nextExercise = session.exercises[exIdx + 1]
  const many = live.sessions.length > 1
  const personName = (s: LiveSession) => (s.user.id === meId ? 'Я' : s.user.first_name)

  // After ✓ the next row may be below the fold (pairs П/Л make long lists): bring it up.
  useEffect(() => {
    document.querySelector('.live [aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [active?.key, personIdx, exIdx])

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
    setSelectedKey(null)
    setDraft(null)
  }

  function goPerson(i: number) {
    setPersonIdx(i)
    resetEditor()
  }

  function goExercise(i: number) {
    setExerciseIdx(prev => ({ ...prev, [sid]: i }))
    resetEditor()
  }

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

  function record(row: Row) {
    if (!exercise || row.weight === null) return
    const updated = mutate(key, p => markSending(p, row.key))
    const sending = updated.rows.find(r => r.key === row.key)!
    tg?.HapticFeedback?.impactOccurred('medium')
    showUndo({
      planKey: key, rowKey: row.key, personIdx, exerciseIdx: { ...exerciseIdx, [sid]: exIdx },
      label: `${many ? `${personName(session)}: п` : 'П'}одход ${updated.rows.indexOf(sending) + 1} записан`,
    })
    resetEditor()
    if (alternate && many) setPersonIdx((personIdx + 1) % live.sessions.length)
    void send(sid, exercise.exercise, key, sending)
  }

  function retry(row: Row) {
    if (!exercise) return
    const again = mutate(key, p => ({
      ...p, rows: p.rows.map(r => (r.key === row.key ? { ...r, status: 'saving' as const } : r)),
    })).rows.find(r => r.key === row.key)!
    void send(sid, exercise.exercise, key, again)
  }

  function showUndo(u: Undo) {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    setUndo(u)
    undoTimer.current = window.setTimeout(() => setUndo(null), UNDO_MS)
  }

  async function undoLast() {
    if (!undo) return
    const u = undo
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    setUndo(null)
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
    setPersonIdx(u.personIdx)
    setExerciseIdx(u.exerciseIdx)
    resetEditor()
  }

  // ── Editing ─────────────────────────────────────────────────────────

  function tapRow(row: Row) {
    if (row.status === 'failed') { retry(row); return }
    if (row.status === 'saving') return
    if (row.key === active?.key || row.key === selectedKey) { resetEditor(); return }
    setSelectedKey(row.key)
    setDraft(row.status === 'saved' ? { weight: row.weight, reps: row.reps } : null)
  }

  function changeWeight(value: number) {
    if (!target) return
    const weight = Math.max(0, Math.round(value * 100) / 100)
    if (editingRecorded) setDraft(d => ({ reps: d?.reps ?? target.reps, weight }))
    else mutate(key, p => setWeight(p, target.key, weight))
  }

  function changeReps(value: number) {
    if (!target) return
    const reps = Math.max(0, Math.round(value))
    if (editingRecorded) setDraft(d => ({ weight: d?.weight ?? target.weight, reps }))
    else mutate(key, p => setReps(p, target.key, reps))
  }

  async function saveRecordedEdit() {
    if (!target || !draft || target.setId === null || draft.weight === null) return
    try {
      await api.patch<LiveSet>(`/api/live/sets/${target.setId}`, { weight_kg: draft.weight, reps: draft.reps })
      mutate(key, p => setReps(setWeight(p, target.key, draft.weight), target.key, draft.reps))
      resetEditor()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function toggleRowWarmup(row: Row) {
    setSheet(null)
    if (row.status === 'saved' && row.setId !== null) {
      try {
        await api.patch<LiveSet>(`/api/live/sets/${row.setId}`, { warmup: !row.warmup })
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Ошибка')
        return
      }
    }
    mutate(key, p => toggleWarmup(p, row.key))
  }

  async function deleteRow(row: Row, number: number) {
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
    if (row.key === selectedKey) resetEditor()
    mutate(key, p => removeRow(p, row.key))
  }

  // ── Exercise marks, list ────────────────────────────────────────────

  async function markExercise(change: { effort?: Effort | null; note?: string | null }) {
    if (!exercise) return
    try {
      const updated = await api.patch<LiveSession>(
        `/api/live/sessions/${sid}/exercises/${encodeURIComponent(exercise.exercise)}`, change,
      )
      applySession(updated)
      tg?.HapticFeedback?.selectionChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  /** Whether the person is between exercises: nothing left to do in their current one. */
  function betweenExercises(sessionId: number): boolean {
    const s = liveRef.current.sessions.find(x => x.session_id === sessionId)
    if (!s || s.exercises.length === 0) return true
    const current = s.exercises[Math.min(exerciseIdx[sessionId] ?? 0, s.exercises.length - 1)]
    const p = plansRef.current[planKey(sessionId, current.exercise)]
    return !p || !activeRow(p)
  }

  /** Adds the exercise to the current person and to those ticked «И <имя> тоже»; each gets
   *  rows from their own last time. The current person moves to it; somebody else moves
   *  only when their current exercise is done, so nobody is pulled out of an exercise. */
  async function addExercise(name: string, alsoFor: number[]) {
    const cleaned = name.split(/\s+/).filter(Boolean).join(' ')
    const targets = [sid, ...alsoFor.filter(id => id !== sid)]
    const moved: Record<number, number> = {}
    try {
      for (const target of targets) {  // one by one: the database takes one writer at a time
        const moves = target === sid || betweenExercises(target)
        const updated = await api.post<LiveSession>(`/api/live/sessions/${target}/exercises`, { exercise: name })
        applySession(updated)
        const index = updated.exercises.findIndex(e => e.exercise === cleaned)
        if (moves) moved[target] = index >= 0 ? index : updated.exercises.length - 1
      }
    } finally {
      setExerciseIdx(prev => ({ ...prev, ...moved }))
      resetEditor()
    }
    setSheet(null)
  }

  async function removeExercise() {
    if (!exercise) return
    try {
      const names = session.exercises.map(e => e.exercise).filter(n => n !== exercise.exercise)
      applySession(await api.put<LiveSession>(`/api/live/sessions/${sid}/exercises`, names))
      goExercise(Math.max(0, exIdx - 1))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function finish() {
    setFinishing(true)
    setError('')
    try {
      await Promise.all(pending.current.values())
      await api.post('/api/live/finish', {})
      tg?.HapticFeedback?.notificationOccurred('success')
      onFinished()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
      setFinishing(false)
      setSheet(null)
    }
  }

  // ── Render ──────────────────────────────────────────────────────────

  const sheetRow = sheet?.kind === 'row' ? plan?.rows.find(r => r.key === sheet.rowKey) : undefined
  const unsaved = Object.values(plans).reduce((n, p) => n + p.rows.filter(r => r.status === 'failed').length, 0)
  const recordedSets = plan ? plan.rows.filter(r => r.status !== 'planned').length : 0

  return (
    <div
      className={`live${many ? ' live--person' : ''}`}
      style={{ '--person': personColor(personIdx) } as CSSProperties}
    >
      <header className="live__top">
        <button type="button" className="live-icon-btn" aria-label="Свернуть" onClick={onClose}>‹</button>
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
          >⇄ чередовать</button>
        </div>
      )}

      {error && (
        <p className="form-error live__error" role="alert" onClick={() => setError('')}>{error}</p>
      )}

      {exercise && plan ? (
        <>
          <section className="live__exercise">
            <h2>{exercise.exercise}</h2>
            <p className="live__last">
              {exercise.last
                ? `прошлый раз ${dayMonth(exercise.last.date)}: ${formatSets(exercise.last.sets)}`
                : 'впервые — введи вес'}
            </p>
            <div className="live-toggles">
              <button
                type="button"
                className={`live-toggle${plan.perSide ? ' is-on' : ''}`}
                aria-pressed={plan.perSide}
                onClick={() => mutate(key, p => setPerSide(p, !p.perSide))}
              >вес на сторону</button>
              <button
                type="button"
                className={`live-toggle${plan.sides ? ' is-on' : ''}`}
                aria-pressed={plan.sides}
                onClick={() => mutate(key, p => setSides(p, !p.sides))}
              >по сторонам П/Л</button>
            </div>
          </section>

          <ol className="set-list" aria-label="Подходы">
            {plan.rows.map((row, i) => (
              <SetRow
                key={row.key}
                row={row}
                number={i + 1}
                active={row.key === active?.key}
                selected={row.key === selectedKey}
                onCheck={() => record(row)}
                onTap={() => tapRow(row)}
                onLongPress={() => { tg?.HapticFeedback?.selectionChanged(); setSheet({ kind: 'row', rowKey: row.key }) }}
              />
            ))}
          </ol>
          <button type="button" className="live-add-set" onClick={() => mutate(key, addRow)}>+ подход</button>

          <div className="live-marks">
            {(Object.keys(EFFORT_LABELS) as Effort[]).map(effort => (
              <button
                key={effort}
                type="button"
                className={`live-chip-btn${exercise.effort === effort ? ' is-on' : ''}`}
                aria-pressed={exercise.effort === effort}
                onClick={() => markExercise({ effort: exercise.effort === effort ? null : effort })}
              >{EFFORT_LABELS[effort]}</button>
            ))}
            <button
              type="button"
              className={`live-chip-btn${exercise.note ? ' is-on' : ''}`}
              onClick={() => { setNoteText(exercise.note ?? ''); setSheet({ kind: 'note' }) }}
            >заметка</button>
          </div>
          {exercise.note && <p className="live__note">{exercise.note}</p>}
          {recordedSets === 0 && (
            <button type="button" className="live-link" onClick={removeExercise}>убрать упражнение из тренировки</button>
          )}
        </>
      ) : (
        <div className="live-empty">
          <p>{many ? `У ${personName(session) === 'Я' ? 'тебя' : personName(session)} пока нет упражнений` : 'Упражнений пока нет'}</p>
          <button type="button" className="btn btn-primary live-big" onClick={() => setSheet({ kind: 'picker' })}>
            + Добавить упражнение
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
            {selected && (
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
        <nav className="live-nav" aria-label="Упражнения">
          <button type="button" disabled={exIdx === 0 || !exercise} onClick={() => goExercise(exIdx - 1)}>‹ пред.</button>
          <button type="button" className="live-nav__add" onClick={() => setSheet({ kind: 'picker' })}>+ упражнение</button>
          <button type="button" disabled={!nextExercise} onClick={() => goExercise(exIdx + 1)}>
            {nextExercise ? <><span className="live-nav__next">след.: {nextExercise.exercise}</span> ›</> : 'след. ›'}
          </button>
        </nav>
      </div>

      {sheet?.kind === 'row' && sheetRow && (
        <Sheet title={`Подход ${plan!.rows.indexOf(sheetRow) + 1}`} onClose={() => setSheet(null)}>
          <button
            type="button"
            className="btn btn-secondary live-big"
            disabled={sheetRow.status === 'saving' || sheetRow.status === 'failed'}
            onClick={() => toggleRowWarmup(sheetRow)}
          >{sheetRow.warmup ? 'Не разминка' : 'Разминка'}</button>
          <button
            type="button"
            className="btn btn-secondary live-big live-danger"
            disabled={sheetRow.status === 'saving'}
            onClick={() => deleteRow(sheetRow, plan!.rows.indexOf(sheetRow) + 1)}
          >Удалить</button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setSheet(null)}>Отмена</button>
        </Sheet>
      )}

      {sheet?.kind === 'note' && exercise && (
        <Sheet title={`Заметка: ${exercise.exercise}`} onClose={() => setSheet(null)}>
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
            onClick={() => { setSheet(null); markExercise({ note: noteText.trim() || null }) }}
          >Сохранить</button>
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
          onPick={addExercise}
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
              вернись и нажми «↻» на строке.
            </p>
          )}
          <button type="button" className="btn btn-primary live-big live-finish-confirm" disabled={finishing} onClick={finish}>
            {finishing ? 'Завершаю…' : 'Завершить'}
          </button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setSheet(null)}>Продолжить тренировку</button>
        </Sheet>
      )}
    </div>
  )
}
