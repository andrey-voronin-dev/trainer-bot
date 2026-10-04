import { useState } from 'react'
import { api } from '../../api/client'
import type { WorkoutSession } from '../../api/types'
import { tg } from '../../lib/telegram'
import ParticipantChips, { toggleParticipant, useOtherPeople } from './Participants'

interface Props {
  me: { id: number; first_name: string }
  isTrainer: boolean
  onSaved: (sessions: WorkoutSession[]) => void
  onClose: () => void
}

const KINDS = [
  { kind: 'boxing', label: '🥊 Бокс' },
  { kind: 'other', label: '📝 Другое' },
] as const

/** «Записать бокс / другое»: a workout written as text, saved finished at once —
 *  one per participant, no sets. */
export default function NoteWorkout({ me, isTrainer, onSaved, onClose }: Props) {
  const people = useOtherPeople(isTrainer, me.id)
  const [chosen, setChosen] = useState<number[]>([me.id])
  const [kind, setKind] = useState<'boxing' | 'other'>('boxing')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    try {
      const saved = await api.post<WorkoutSession[]>('/api/sessions/note', { participants: chosen, kind, notes: notes.trim() })
      tg?.HapticFeedback?.notificationOccurred('success')
      onSaved(saved)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
      setBusy(false)
    }
  }

  return (
    <div className="live live--start">
      <header className="live__top">
        <button type="button" className="live-icon-btn" aria-label="Назад" onClick={onClose}>‹</button>
        <div className="live__title"><strong>Бокс / другое</strong></div>
      </header>

      {error && <p className="form-error" role="alert">{error}</p>}

      <section className="live-start">
        {isTrainer && (
          <>
            <h2>Кто тренировался</h2>
            <ParticipantChips meId={me.id} people={people} chosen={chosen} onToggle={id => setChosen(prev => toggleParticipant(prev, id))} />
          </>
        )}

        <h2>Что за тренировка</h2>
        <div className="live-kinds" role="radiogroup" aria-label="Вид тренировки">
          {KINDS.map(k => (
            <button
              key={k.kind}
              type="button"
              role="radio"
              aria-checked={kind === k.kind}
              className={`live-kind${kind === k.kind ? ' is-on' : ''}`}
              onClick={() => setKind(k.kind)}
            >{k.label}</button>
          ))}
        </div>

        <label className="live-start__sub" htmlFor="note-workout-text">Что делали</label>
        <textarea
          id="note-workout-text"
          className="form-input live-note-input"
          placeholder={kind === 'boxing' ? '3 раунда на мешке, 2 раунда спарринг…' : 'Йога 40 минут, бег 5 км…'}
          value={notes}
          maxLength={512}
          rows={5}
          onChange={e => setNotes(e.target.value)}
        />

        <button type="button" className="btn btn-primary live-big" disabled={busy || !notes.trim()} onClick={save}>
          {busy ? 'Сохраняю…' : 'Сохранить'}
        </button>
      </section>
    </div>
  )
}
