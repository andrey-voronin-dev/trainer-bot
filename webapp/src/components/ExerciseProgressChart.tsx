import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { ExerciseProgress } from '../api/types'
import Chart from './Chart'

interface Props {
  // '/api' for the current user, '/api/admin/clients/{id}' for a trainer's client
  apiPrefix: string
  exerciseName: string
}

const MSK = 'Europe/Moscow'
function utc(s: string) { return new Date(s.endsWith('Z') || s.includes('+') ? s : s + 'Z') }

export default function ExerciseProgressChart({ apiPrefix, exerciseName }: Props) {
  const [progress, setProgress] = useState<ExerciseProgress | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setProgress(null)
    setError('')
    api.get<ExerciseProgress>(`${apiPrefix}/stats/exercise/${encodeURIComponent(exerciseName)}`)
      .then(data => { if (!cancelled) setProgress(data) })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'Ошибка') })
    return () => { cancelled = true }
  }, [apiPrefix, exerciseName])

  if (error) return <p className="form-error">{error}</p>
  if (!progress) return null

  const points = progress.data.map(p => ({
    date: utc(p.date).toLocaleDateString('ru-RU', { timeZone: MSK, month: 'short', day: 'numeric' }),
    weight: p.max_weight,
  }))
  const title = `${progress.exercise_name ?? exerciseName} — прогресс`

  return (
    <div className="card mb-12" style={{ marginTop: 12 }}>
      <h3 className="mb-8">{title}</h3>
      {points.length > 1
        ? <Chart data={points} xKey="date" yKey="weight" unit=" кг" color="var(--green)" />
        : <p className="hint" style={{ fontSize: 13 }}>Для графика нужны хотя бы две тренировки с этим упражнением.</p>}
    </div>
  )
}
