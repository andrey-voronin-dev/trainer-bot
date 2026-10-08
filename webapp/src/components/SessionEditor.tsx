import { useState } from 'react'
import { api, errorText } from '../api/client'
import type { ExerciseDictionary, LiveSet, WorkoutSession, WorkoutSet } from '../api/types'
import { newUid } from '../lib/liveRows'
import { exercisesWithSets, formatNumber, isNoteWorkout, parseNumber } from '../lib/sets'
import { confirmAction } from '../lib/telegram'
import { MSK, utc } from '../lib/time'
import { PlusIcon, TrashIcon } from './Icons'
import ExercisePicker from './live/ExercisePicker'

interface Props {
  session: WorkoutSession
  /** '/api' for your own workout, '/api/admin/clients/{id}' for a client's. */
  apiPrefix?: string
  onUpdated: (s: WorkoutSession) => void
  onDeleted: () => void
  /** Saved: back to the workout. */
  onDone: () => void
}

/** A set as the fields show it: a stored one (id > 0) or one added here (id < 0). */
interface Draft {
  id: number
  exercise: string
  weight: string
  reps: string
  side: 'R' | 'L' | null
  warmup: boolean
}

function fmt(dt: string) {
  return utc(dt).toLocaleString('ru-RU', { timeZone: MSK, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
}

function toLocalInputValue(utcStr: string): string {
  const msk = new Date(utc(utcStr).toLocaleString('sv-SE', { timeZone: MSK }))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${msk.getFullYear()}-${pad(msk.getMonth() + 1)}-${pad(msk.getDate())}T${pad(msk.getHours())}:${pad(msk.getMinutes())}`
}

const draftOf = (s: WorkoutSet): Draft => ({
  id: s.id, exercise: s.exercise, weight: formatNumber(s.per_side ? s.weight_kg * 2 : s.weight_kg),
  reps: String(s.reps), side: s.side, warmup: s.warmup,
})

const parseReps = (text: string): number | null => (/^\d{1,4}$/.test(text.trim()) && Number(text) <= 1000 ? Number(text) : null)

let nextNewId = -1

/** «Изменить тренировку» (TR01, CL01 — the sheet of a day): the start and the length, the note
 *  (for boxing and other — the text itself), every set's weight and reps, a bin per set; a set
 *  or an exercise forgotten at the gym is added here. Everything goes on «Сохранить». */
export default function SessionEditor({ session, apiPrefix = '/api', onUpdated, onDeleted, onDone }: Props) {
  const note = isNoteWorkout(session)  // boxing and the like: the text is the workout
  const durationMin = session.finished_at
    ? Math.round((utc(session.finished_at).getTime() - utc(session.started_at).getTime()) / 60000)
    : null

  const [notes, setNotes] = useState(session.notes ?? '')
  const [startedAt, setStartedAt] = useState(toLocalInputValue(session.started_at))
  const [minutes, setMinutes] = useState(String(durationMin ?? 0))
  const [stored, setStored] = useState<WorkoutSet[]>(session.sets)
  const [drafts, setDrafts] = useState<Draft[]>(() => session.sets.map(draftOf))
  const [added, setAdded] = useState<string[]>([])  // exercises added here, no set stored yet
  const [picking, setPicking] = useState(false)
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(() => api.peek<ExerciseDictionary>('/api/exercises') ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const names = [
    ...exercisesWithSets({ exercises: session.exercises, sets: stored }).map(e => e.exercise),
    ...added,
  ].filter((n, i, all) => all.indexOf(n) === i)

  function edit(id: number, field: 'weight' | 'reps', value: string) {
    setDrafts(prev => prev.map(d => (d.id === id ? { ...d, [field]: value } : d)))
  }

  /** «+ подход»: like the last set of the exercise, ready to be changed. */
  function addSet(exercise: string) {
    const last = [...drafts].reverse().find(d => d.exercise === exercise && !d.warmup)
    setDrafts(prev => [...prev, {
      id: nextNewId--, exercise, weight: last?.weight ?? '', reps: last?.reps ?? '10', side: null, warmup: false,
    }])
  }

  function openPicker() {
    setPicking(true)
    if (!dictionary) api.get<ExerciseDictionary>('/api/exercises').then(setDictionary).catch(() => {})
  }

  async function addExercises(list: string[]) {
    setAdded(prev => [...prev, ...list.filter(n => !names.includes(n))])
    for (const name of list) if (!names.includes(name)) addSet(name)
    setPicking(false)
  }

  async function removeSet(d: Draft, number: number) {
    if (d.id < 0) { setDrafts(prev => prev.filter(x => x.id !== d.id)); return }
    const text = `${d.weight} × ${d.reps}`
    if (!(await confirmAction(`Удалить подход ${number} «${d.exercise}» (${text})? Это нельзя отменить.`))) return
    try {
      await api.delete(`/api/live/sets/${d.id}`)
      const next = stored.filter(x => x.id !== d.id)
      setStored(next)
      setDrafts(prev => prev.filter(x => x.id !== d.id))
      onUpdated({ ...session, sets: next })
    } catch (e) {
      setError(errorText(e))
    }
  }

  async function save() {
    // every field is checked before anything is sent
    const changed: { set: WorkoutSet; weight_kg: number; reps: number }[] = []
    const fresh: { draft: Draft; weight_kg: number; reps: number }[] = []
    for (const d of drafts) {
      const weight = parseNumber(d.weight)
      const reps = parseReps(d.reps)
      if (weight === null || reps === null) {
        setError(`Проверь «${d.exercise}»: вес — число, повторы — целое число`)
        return
      }
      if (d.id < 0) { fresh.push({ draft: d, weight_kg: weight, reps }); continue }
      const set = stored.find(s => s.id === d.id)!
      const shown = set.per_side ? set.weight_kg * 2 : set.weight_kg
      if (weight !== shown || reps !== set.reps) changed.push({ set, weight_kg: weight, reps })
    }
    const length = Number(minutes)
    if (session.finished_at && !(Number.isInteger(length) && length >= 1 && length <= 1440)) {
      setError('Длительность — от 1 до 1440 минут')
      return
    }
    setSaving(true)
    setError('')
    try {
      const start = new Date(startedAt + ':00+03:00')
      const updated = await api.patch<WorkoutSession>(`${apiPrefix}/sessions/${session.id}`, {
        notes: notes.trim() || null,
        started_at: start.toISOString(),
        ...(session.finished_at ? { finished_at: new Date(start.getTime() + length * 60000).toISOString() } : {}),
      })
      let sets = stored
      for (const c of changed) {
        // the full weight: an older per-side set becomes a plain one
        await api.patch(`/api/live/sets/${c.set.id}`, { weight_kg: c.weight_kg, reps: c.reps, per_side: false })
        sets = sets.map(s => (s.id === c.set.id ? { ...s, weight_kg: c.weight_kg, reps: c.reps, per_side: false } : s))
      }
      for (const f of fresh) {
        const setNo = Math.max(0, ...sets.filter(s => s.exercise === f.draft.exercise).map(s => s.set_no)) + 1
        const saved = await api.post<LiveSet>(`/api/live/sessions/${session.id}/sets`, {
          client_uid: newUid(), exercise: f.draft.exercise, set_no: setNo, weight_kg: f.weight_kg, per_side: false,
          reps: f.reps, side: null, warmup: false, effort: null, note: null,
        })
        sets = [...sets, { ...saved, exercise: f.draft.exercise }]
      }
      onUpdated({ ...updated, sets })
      onDone()
    } catch (e) {
      setError(errorText(e))
      setSaving(false)
    }
  }

  async function deleteSession() {
    if (!(await confirmAction(`Удалить тренировку от ${fmt(session.started_at)}? Это нельзя отменить.`))) return
    try {
      await api.delete(`${apiPrefix}/sessions/${session.id}`)
      onDeleted()
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <div className="se">
      <div className="se-when">
        <label className="se-field">
          <span className="t-l">Начало</span>
          <input type="datetime-local" className="t-field" value={startedAt} onChange={e => setStartedAt(e.target.value)} />
        </label>
        {session.finished_at && (
          <label className="se-field se-field--short">
            <span className="t-l">Минут</span>
            <input className="t-field" inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
          </label>
        )}
      </div>

      <label className="se-field">
        <span className="t-l">{note ? 'Что делали' : 'Заметка'}</span>
        {note ? (
          <textarea className="t-field" rows={3} maxLength={512} value={notes} onChange={e => setNotes(e.target.value)} />
        ) : (
          <input className="t-field" value={notes} placeholder="день ног, грудь…" autoComplete="off" onChange={e => setNotes(e.target.value)} />
        )}
      </label>

      {!note && names.map(exercise => {
        const rows = drafts.filter(d => d.exercise === exercise)
        let number = 0
        return (
          <section key={exercise} className="se-ex t-c6" aria-label={exercise}>
            <span className="t-bs">{exercise}</span>
            {rows.map(d => {
              if (d.side !== 'L') number += 1
              const label = `${exercise}, подход ${number}${d.side ? (d.side === 'R' ? ' правая' : ' левая') : ''}`
              return (
                <div key={d.id} className="se-set">
                  <span className="t-s se-set__no">{number}{d.side && <em>{d.side === 'R' ? 'п' : 'л'}</em>}</span>
                  <input
                    className="t-field se-set__in"
                    aria-label={`${label}: вес`}
                    inputMode="decimal"
                    value={d.weight}
                    placeholder="кг"
                    onChange={e => edit(d.id, 'weight', e.target.value)}
                  />
                  <span className="t-s">кг ×</span>
                  <input
                    className="t-field se-set__in"
                    aria-label={`${label}: повторы`}
                    inputMode="numeric"
                    value={d.reps}
                    onChange={e => edit(d.id, 'reps', e.target.value)}
                  />
                  {d.warmup && <span className="sr__tag">разминка</span>}
                  <button type="button" className="t-grip se-set__bin" aria-label={`Удалить: ${label}`} onClick={() => removeSet(d, number)}>
                    <TrashIcon />
                  </button>
                </div>
              )
            })}
            <button type="button" className="t-lk" onClick={() => addSet(exercise)}><PlusIcon size={14} />подход</button>
          </section>
        )
      })}

      {!note && (
        <button type="button" className="t-second" onClick={openPicker}>
          <span className="ic" style={{ color: 'var(--accent)' }}><PlusIcon size={16} />упражнение</span>
        </button>
      )}

      {error && <p className="t-err" role="alert">{error}</p>}
      <button type="button" className="t-main" disabled={saving} onClick={save}>{saving ? 'Сохраняю…' : 'Сохранить'}</button>
      <button type="button" className="t-lk t-lk--danger" onClick={deleteSession}>Удалить тренировку</button>

      {picking && (
        <ExercisePicker
          dictionary={dictionary}
          taken={names}
          others={[]}
          onAdd={addExercises}
          onClose={() => setPicking(false)}
          onDictionaryChange={setDictionary}
        />
      )}
    </div>
  )
}
