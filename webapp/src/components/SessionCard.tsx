import { useState } from 'react'
import { api } from '../api/client'
import type { WorkoutSession, WorkoutSet } from '../api/types'
import {
  EFFORT_LABELS, exercisesWithSets, formatNumber, formatSets, isNoteWorkout, noteWorkoutText, parseNumber, setsVolume,
} from '../lib/sets'
import { confirmAction } from '../lib/telegram'
import { CloseIcon } from './Icons'
import { MSK, utc } from '../lib/time'

interface Props {
  session: WorkoutSession
  onDeleted: () => void
  onUpdated: (s: WorkoutSession) => void
  apiPrefix?: string
  /** Opened from a sheet straight into editing; onDone when saved or given up. */
  startEditing?: boolean
  onDone?: () => void
}

function fmt(dt: string) {
  return utc(dt).toLocaleString('ru-RU', {
    timeZone: MSK,
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

function toLocalInputValue(utcStr: string): string {
  const msk = new Date(utc(utcStr).toLocaleString('sv-SE', { timeZone: MSK }))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${msk.getFullYear()}-${pad(msk.getMonth() + 1)}-${pad(msk.getDate())}T${pad(msk.getHours())}:${pad(msk.getMinutes())}`
}

type SetDraft = { weight: string; reps: string }

const draftOf = (s: WorkoutSet): SetDraft => ({ weight: formatNumber(s.weight_kg), reps: String(s.reps) })

/** A finished workout: exercises set by set ("12×10 ×5", "50×10, 55×8"). In edit mode the
 *  time, the note and every set can be changed; sets are saved through /api/live/sets. */
export default function SessionCard({ session, onDeleted, onUpdated, apiPrefix = '/api', startEditing = false, onDone }: Props) {
  const durationMin = session.finished_at
    ? Math.round((utc(session.finished_at).getTime() - utc(session.started_at).getTime()) / 60000)
    : null

  const [editing, setEditing] = useState(startEditing)
  const [localNotes, setLocalNotes] = useState(session.notes ?? '')
  const [localStartedAt, setLocalStartedAt] = useState(toLocalInputValue(session.started_at))
  const [localDurationMin, setLocalDurationMin] = useState(durationMin ?? 0)
  const [sets, setSets] = useState<WorkoutSet[]>(session.sets)
  const [drafts, setDrafts] = useState<Record<number, SetDraft>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const exercises = exercisesWithSets({ exercises: session.exercises, sets })
  const marks = new Map(session.exercises.map(e => [e.exercise, e]))

  function cancelEdit() {
    if (onDone) { onDone(); return }
    setEditing(false)
    setLocalNotes(session.notes ?? '')
    setLocalStartedAt(toLocalInputValue(session.started_at))
    setLocalDurationMin(durationMin ?? 0)
    setDrafts({})
    setError('')
  }

  function editSet(s: WorkoutSet, field: keyof SetDraft, value: string) {
    setDrafts(prev => ({ ...prev, [s.id]: { ...(prev[s.id] ?? draftOf(s)), [field]: value } }))
  }

  async function save() {
    // Validate every changed set before anything is sent.
    const changed: { set: WorkoutSet; weight_kg: number; reps: number }[] = []
    for (const s of sets) {
      const draft = drafts[s.id]
      if (!draft) continue
      const weight = parseNumber(draft.weight)
      const reps = parseNumber(draft.reps)
      if (weight === null || reps === null || !Number.isInteger(reps)) {
        setError(`Проверь подход «${s.exercise}» №${s.set_no}: вес — число, повторы — целое число`)
        return
      }
      if (weight !== s.weight_kg || reps !== s.reps) changed.push({ set: s, weight_kg: weight, reps })
    }
    setSaving(true)
    setError('')
    try {
      const newStartedAt = new Date(localStartedAt + ':00+03:00').toISOString()
      const newFinishedAt = session.finished_at
        ? new Date(new Date(localStartedAt + ':00+03:00').getTime() + localDurationMin * 60000).toISOString()
        : undefined
      const updated = await api.patch<WorkoutSession>(`${apiPrefix}/sessions/${session.id}`, {
        notes: localNotes || null,
        started_at: newStartedAt,
        ...(newFinishedAt ? { finished_at: newFinishedAt } : {}),
      })
      const savedSets = new Map<number, WorkoutSet>()
      for (const c of changed) {
        await api.patch(`/api/live/sets/${c.set.id}`, { weight_kg: c.weight_kg, reps: c.reps })
        savedSets.set(c.set.id, { ...c.set, weight_kg: c.weight_kg, reps: c.reps })
      }
      const nextSets = sets.map(s => savedSets.get(s.id) ?? s)
      setSets(nextSets)
      setDrafts({})
      onUpdated({ ...updated, sets: nextSets })
      setEditing(false)
      onDone?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setSaving(false)
    }
  }

  async function deleteSet(s: WorkoutSet) {
    const text = formatSets([s])
    if (!(await confirmAction(`Удалить подход «${s.exercise}» ${text}? Это нельзя отменить.`))) return
    try {
      await api.delete(`/api/live/sets/${s.id}`)
      const nextSets = sets.filter(x => x.id !== s.id)
      setSets(nextSets)
      onUpdated({ ...session, sets: nextSets })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function deleteSession() {
    if (!(await confirmAction(`Удалить тренировку от ${fmt(session.started_at)}? Это нельзя отменить.`))) return
    try {
      await api.delete(`${apiPrefix}/sessions/${session.id}`)
      onDeleted()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  const vol = setsVolume(sets)
  const note = isNoteWorkout(session)  // boxing and the like: the text is the workout

  if (!editing) {
    return (
      <div className="card">
        <div className="flex-between mb-8">
          <span style={{ fontWeight: 600, fontSize: 14 }}>{fmt(session.started_at)}</span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {!!durationMin && (
              <span className="hint" style={{ fontSize: 13 }}>{durationMin} мин</span>
            )}
            <button
              className="btn btn-ghost btn-sm"
              style={{ width: 'auto', color: 'var(--accent)' }}
              onClick={() => setEditing(true)}
            >Изменить</button>
          </div>
        </div>

        {note ? (
          <p className="session-note">{noteWorkoutText({ kind: session.kind as 'boxing' | 'other', notes: localNotes })}</p>
        ) : localNotes && (
          <p className="hint mb-8" style={{ fontSize: 13, fontStyle: 'italic' }}>{localNotes}</p>
        )}

        {note ? null : exercises.length > 0 ? (
          <>
            {exercises.map(ex => {
              const mark = marks.get(ex.exercise)
              return (
                <div key={ex.exercise} className="session-ex">
                  <div className="session-ex__line">
                    <span className="session-ex__name">{ex.exercise}</span>
                    <span className="session-ex__sets">{formatSets(ex.sets)}</span>
                  </div>
                  {(mark?.effort || mark?.note) && (
                    <div className="session-ex__marks">
                      {mark.effort && <span className="badge badge-orange">{EFFORT_LABELS[mark.effort]}</span>}
                      {mark.note && <span>{mark.note}</span>}
                    </div>
                  )}
                  {ex.sets.filter(st => st.effort || st.note).map(st => (
                    <div key={st.id} className="session-ex__marks">
                      <span>подход {st.set_no}{st.side === 'R' ? ' п' : st.side === 'L' ? ' л' : ''}</span>
                      {st.effort && <span className="badge badge-orange">{EFFORT_LABELS[st.effort]}</span>}
                      {st.note && <span>{st.note}</span>}
                    </div>
                  ))}
                </div>
              )
            })}
            {vol > 0 && (
              <div className="flex-between mt-8">
                <span className="hint" style={{ fontSize: 12 }}>Объём</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--green)' }}>
                  {Math.round(vol).toLocaleString('ru-RU')} кг
                </span>
              </div>
            )}
          </>
        ) : (
          <p className="hint" style={{ fontSize: 13 }}>Подходов нет</p>
        )}
      </div>
    )
  }

  return (
    <div className="card">
      <div className="flex-between mb-10">
        <span style={{ fontWeight: 600, fontSize: 14 }}>{fmt(session.started_at)}</span>
        <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '2px 8px' }} aria-label="Закрыть" onClick={cancelEdit}>
          <CloseIcon size={16} />
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, marginBottom: 10 }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label className="form-label">Время начала</label>
          <input
            type="datetime-local"
            className="form-input"
            value={localStartedAt}
            onChange={e => setLocalStartedAt(e.target.value)}
          />
        </div>
        {session.finished_at && (
          <div className="form-group" style={{ marginBottom: 0, minWidth: 80 }}>
            <label className="form-label">Мин.</label>
            <input
              type="number"
              className="form-input"
              min={1}
              max={1440}
              value={localDurationMin}
              onChange={e => setLocalDurationMin(Math.max(1, parseInt(e.target.value) || 1))}
            />
          </div>
        )}
      </div>

      <div className="form-group" style={{ marginBottom: 10 }}>
        <label className="form-label" htmlFor={`session-notes-${session.id}`}>{note ? 'Что делали' : 'Заметка'}</label>
        {note ? (
          <textarea
            id={`session-notes-${session.id}`}
            className="form-input"
            rows={3}
            maxLength={512}
            value={localNotes}
            onChange={e => setLocalNotes(e.target.value)}
          />
        ) : (
          <input
            id={`session-notes-${session.id}`}
            className="form-input"
            value={localNotes}
            onChange={e => setLocalNotes(e.target.value)}
            placeholder="День ног, грудь…"
            autoComplete="off"
          />
        )}
      </div>

      {exercises.map(ex => (
        <div key={ex.exercise} className="session-edit-ex">
          <strong>{ex.exercise}</strong>
          {ex.sets.map((s, i) => {
            const draft = drafts[s.id] ?? draftOf(s)
            const label = `${ex.exercise}, подход ${i + 1}`
            return (
              <div key={s.id} className="session-edit-set">
                <span className="session-edit-set__no">
                  {i + 1}{s.side ? (s.side === 'R' ? ' П' : ' Л') : ''}{s.warmup ? ' р' : ''}
                </span>
                <input
                  className="form-input"
                  aria-label={`${label}: вес`}
                  inputMode="decimal"
                  value={draft.weight}
                  onChange={e => editSet(s, 'weight', e.target.value)}
                />
                <span className="hint">{s.per_side ? 'кг/ст ×' : 'кг ×'}</span>
                <input
                  className="form-input"
                  aria-label={`${label}: повторы`}
                  inputMode="numeric"
                  value={draft.reps}
                  onChange={e => editSet(s, 'reps', e.target.value)}
                />
                <button
                  className="btn btn-ghost btn-sm"
                  aria-label={`Удалить: ${label}`}
                  style={{ width: 'auto', padding: '2px 8px', flexShrink: 0 }}
                  onClick={() => deleteSet(s)}
                ><CloseIcon size={14} /></button>
              </div>
            )
          })}
        </div>
      ))}

      {error && <p className="form-error">{error}</p>}

      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-primary" style={{ flex: 1 }} onClick={save} disabled={saving}>
          {saving ? 'Сохраняю…' : 'Сохранить'}
        </button>
        <button
          className="btn btn-ghost btn-sm"
          style={{ width: 'auto', padding: '0 14px', color: 'var(--accent)' }}
          onClick={deleteSession}
        >
          Удалить
        </button>
      </div>
    </div>
  )
}
