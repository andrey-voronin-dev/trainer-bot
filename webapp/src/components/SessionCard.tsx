import { useState } from 'react'
import { api } from '../api/client'
import type { ExerciseEntry, WorkoutSession } from '../api/types'
import { confirmAction } from '../lib/telegram'
import ExerciseForm from './ExerciseForm'

interface Props {
  session: WorkoutSession
  onDeleted: () => void
  onUpdated: (s: WorkoutSession) => void
  apiPrefix?: string
}

const MSK = 'Europe/Moscow'
function utc(s: string) { return new Date(s.endsWith('Z') || s.includes('+') ? s : s + 'Z') }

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

function calcVolume(exercises: ExerciseEntry[]) {
  return exercises.reduce((sum, e) => sum + e.sets * e.reps * e.weight_kg, 0)
}

type EditEx = { id: number; name: string; sets: number; reps: number; weight_kg: number; order: number }

export default function SessionCard({ session, onDeleted, onUpdated, apiPrefix = '/api' }: Props) {
  const durationMin = session.finished_at
    ? Math.round((utc(session.finished_at).getTime() - utc(session.started_at).getTime()) / 60000)
    : null

  const [editing, setEditing] = useState(false)
  const [localNotes, setLocalNotes] = useState(session.notes ?? '')
  const [localStartedAt, setLocalStartedAt] = useState(toLocalInputValue(session.started_at))
  const [localDurationMin, setLocalDurationMin] = useState(durationMin ?? 0)
  const [localExercises, setLocalExercises] = useState<EditEx[]>(session.exercises)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  function cancelEdit() {
    setEditing(false)
    setLocalNotes(session.notes ?? '')
    setLocalStartedAt(toLocalInputValue(session.started_at))
    setLocalDurationMin(durationMin ?? 0)
    setLocalExercises(session.exercises)
    setError('')
  }

  async function save() {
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
      for (const ex of localExercises) {
        await api.put(`${apiPrefix}/sessions/${session.id}/exercises/${ex.id}`, {
          name: ex.name, sets: ex.sets, reps: ex.reps, weight_kg: ex.weight_kg,
        })
      }
      onUpdated({ ...updated, exercises: localExercises })
      setEditing(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setSaving(false)
    }
  }

  async function deleteExercise(exercise: EditEx) {
    if (!(await confirmAction(`Удалить упражнение «${exercise.name}»? Это нельзя отменить.`))) return
    try {
      await api.delete(`${apiPrefix}/sessions/${session.id}/exercises/${exercise.id}`)
      setLocalExercises(prev => prev.filter(e => e.id !== exercise.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function addExercise(data: { name: string; sets: number; reps: number; weight_kg: number }) {
    try {
      const entry = await api.post<ExerciseEntry>(`${apiPrefix}/sessions/${session.id}/exercises`, {
        ...data, order: localExercises.length,
      })
      setLocalExercises(prev => [...prev, entry])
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

  const vol = calcVolume(localExercises)

  if (!editing) {
    return (
      <div className="card">
        <div className="flex-between mb-8">
          <span style={{ fontWeight: 600, fontSize: 14 }}>{fmt(session.started_at)}</span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {session.finished_at && (
              <span className="hint" style={{ fontSize: 13 }}>{durationMin} мин</span>
            )}
            <button
              className="btn btn-ghost btn-sm"
              style={{ width: 'auto', padding: '2px 8px' }}
              onClick={() => setEditing(true)}
            >✏</button>
          </div>
        </div>

        {localNotes && (
          <p className="hint mb-8" style={{ fontSize: 13, fontStyle: 'italic' }}>{localNotes}</p>
        )}

        {localExercises.length > 0 ? (
          <>
            {localExercises.map(ex => (
              <div key={ex.id} className="flex-between" style={{ padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
                <span style={{ fontSize: 14 }}>{ex.name}</span>
                <span className="hint" style={{ fontSize: 13 }}>
                  {ex.sets}×{ex.reps} @ <strong style={{ color: 'var(--accent2)' }}>{ex.weight_kg} кг</strong>
                </span>
              </div>
            ))}
            {vol > 0 && (
              <div className="flex-between mt-8">
                <span className="hint" style={{ fontSize: 12 }}>Объём</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--green)' }}>
                  {Math.round(vol).toLocaleString()} кг
                </span>
              </div>
            )}
          </>
        ) : (
          <p className="hint" style={{ fontSize: 13 }}>Упражнений нет</p>
        )}
      </div>
    )
  }

  return (
    <div className="card">
      <div className="flex-between mb-10">
        <span style={{ fontWeight: 600, fontSize: 14 }}>{fmt(session.started_at)}</span>
        <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '2px 8px' }} onClick={cancelEdit}>
          ✕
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
        <label className="form-label">Заметка</label>
        <input
          className="form-input"
          value={localNotes}
          onChange={e => setLocalNotes(e.target.value)}
          placeholder="День ног, грудь…"
          autoComplete="off"
        />
      </div>

      {localExercises.map((ex, i) => (
        <div key={ex.id} style={{ background: 'var(--bg-input)', borderRadius: 10, padding: '10px 12px', marginBottom: 8 }}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
            <input
              className="form-input"
              style={{ fontWeight: 600, fontSize: 14, flex: 1 }}
              value={ex.name}
              onChange={e => setLocalExercises(prev => prev.map((item, j) => j === i ? { ...item, name: e.target.value } : item))}
            />
            <button
              className="btn btn-ghost btn-sm"
              style={{ width: 'auto', padding: '2px 8px', flexShrink: 0 }}
              onClick={() => deleteExercise(ex)}
            >✕</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
            {(['sets', 'reps', 'weight_kg'] as const).map(field => (
              <div key={field}>
                <label className="form-label">{field === 'sets' ? 'Подходы' : field === 'reps' ? 'Повт.' : 'кг'}</label>
                <input
                  type="number"
                  className="form-input"
                  style={{ padding: '4px 8px', fontSize: 13 }}
                  value={ex[field]}
                  min={field === 'weight_kg' ? 0 : 1}
                  step={field === 'weight_kg' ? 0.5 : 1}
                  onChange={e => setLocalExercises(prev => prev.map((item, j) => j === i ? { ...item, [field]: +e.target.value } : item))}
                />
              </div>
            ))}
          </div>
        </div>
      ))}

      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, marginBottom: 10 }}>
        <ExerciseForm compact onAdd={addExercise} />
      </div>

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
