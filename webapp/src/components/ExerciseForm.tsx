import { useState } from 'react'
import { tg } from '../lib/telegram'

interface AddPayload {
  name: string
  sets: number
  reps: number
  weight_kg: number
}

interface Props {
  onAdd: (data: AddPayload) => Promise<void>
  compact?: boolean
}

export default function ExerciseForm({ onAdd, compact = false }: Props) {
  const [name, setName] = useState('')
  const [sets, setSets] = useState('3')
  const [reps, setReps] = useState('10')
  const [weight, setWeight] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handle() {
    if (!name.trim()) { setError('Введи название упражнения'); return }
    const kg = parseFloat(weight)
    if (isNaN(kg) || kg < 0) { setError('Введи вес (0 — вес тела)'); return }
    setError('')
    setLoading(true)
    try {
      await onAdd({ name: name.trim(), sets: parseInt(sets) || 3, reps: parseInt(reps) || 10, weight_kg: kg })
      tg?.HapticFeedback?.impactOccurred('light')
      setName('')
      setWeight('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setLoading(false)
    }
  }

  const inner = (
    <>
      {!compact && <h3 className="mb-12">Добавить упражнение</h3>}
      <div className="form-group">
        <label className="form-label">Упражнение</label>
        <input
          className="form-input"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Жим лёжа, Присед…"
          autoComplete="off"
        />
      </div>
      <div className="grid-3">
        <div className="form-group">
          <label className="form-label">Подходы</label>
          <input type="number" className="form-input" value={sets} onChange={e => setSets(e.target.value)} min="1" inputMode="numeric" />
        </div>
        <div className="form-group">
          <label className="form-label">Повт.</label>
          <input type="number" className="form-input" value={reps} onChange={e => setReps(e.target.value)} min="1" inputMode="numeric" />
        </div>
        <div className="form-group">
          <label className="form-label">кг</label>
          <input type="number" className="form-input" value={weight} onChange={e => setWeight(e.target.value)} step="0.5" min="0" placeholder="0" inputMode="decimal" />
        </div>
      </div>
      {error && <p className="form-error">{error}</p>}
      <button className="btn btn-primary" onClick={handle} disabled={loading}>
        {loading ? 'Добавляю…' : '+ Добавить'}
      </button>
    </>
  )

  return compact ? <>{inner}</> : <div className="card">{inner}</div>
}
