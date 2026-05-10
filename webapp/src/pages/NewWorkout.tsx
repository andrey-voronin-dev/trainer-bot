import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { ExerciseEntry, WorkoutSession } from '../api/types'
import ExerciseForm from '../components/ExerciseForm'
import { tg } from '../lib/telegram'

export default function NewWorkout() {
  const navigate = useNavigate()
  const [step, setStep] = useState<'notes' | 'exercises'>('notes')
  const [notes, setNotes] = useState('')
  const [session, setSession] = useState<WorkoutSession | null>(null)
  const [exercises, setExercises] = useState<ExerciseEntry[]>([])
  const [finishing, setFinishing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (step !== 'exercises') return
    const onBack = () => { if (window.confirm('Discard workout?')) navigate('/') }
    tg?.BackButton?.show()
    tg?.BackButton?.onClick(onBack)
    return () => {
      tg?.BackButton?.offClick(onBack)
      tg?.BackButton?.hide()
    }
  }, [step, navigate])

  async function startSession() {
    try {
      const s = await api.post<WorkoutSession>('/api/sessions', { notes: notes || null })
      setSession(s)
      setStep('exercises')
      tg?.HapticFeedback?.impactOccurred('medium')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
    }
  }

  async function addExercise(data: { name: string; sets: number; reps: number; weight_kg: number }) {
    if (!session) return
    const entry = await api.post<ExerciseEntry>(`/api/sessions/${session.id}/exercises`, {
      ...data,
      order: exercises.length,
    })
    setExercises(prev => [...prev, entry])
  }

  async function finishWorkout() {
    if (!session) return
    setFinishing(true)
    try {
      await api.post(`/api/sessions/${session.id}/finish`, {})
      tg?.HapticFeedback?.notificationOccurred('success')
      navigate('/')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
    } finally {
      setFinishing(false)
    }
  }

  if (step === 'notes') {
    return (
      <div className="page">
        <button className="btn btn-ghost btn-sm mb-12" style={{ width: 'auto' }} onClick={() => navigate('/')}>
          ← Back
        </button>
        <h1 className="mb-16">New Workout</h1>
        <div className="form-group">
          <label className="form-label">Notes (optional)</label>
          <textarea
            className="form-input"
            rows={3}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Leg day, chest day…"
            style={{ resize: 'none' }}
          />
        </div>
        {error && <p className="form-error">{error}</p>}
        <button className="btn btn-primary" onClick={startSession}>
          Start Workout
        </button>
      </div>
    )
  }

  return (
    <div className="page">
      <h1 className="mb-16">Add Exercises</h1>

      {exercises.length > 0 && (
        <div className="mb-16">
          {exercises.map(ex => (
            <div key={ex.id} className="card" style={{ padding: '10px 14px' }}>
              <div className="flex-between">
                <strong>{ex.name}</strong>
                <span className="hint">
                  {ex.sets}×{ex.reps} @ {ex.weight_kg} kg
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <ExerciseForm onAdd={addExercise} />

      {error && <p className="form-error">{error}</p>}

      {exercises.length > 0 && (
        <button className="btn btn-primary mt-16" onClick={finishWorkout} disabled={finishing}>
          {finishing ? 'Saving…' : 'Finish Workout'}
        </button>
      )}
    </div>
  )
}
