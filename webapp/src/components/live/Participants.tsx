import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { AdminUser } from '../../api/types'

/** People the trainer can log besides themselves; nobody for a client. */
export function useOtherPeople(isTrainer: boolean, meId: number): AdminUser[] {
  const [people, setPeople] = useState<AdminUser[]>([])
  useEffect(() => {
    if (!isTrainer) return
    api.get<AdminUser[]>('/api/admin/users').then(users => setPeople(users.filter(u => u.id !== meId))).catch(() => {})
  }, [isTrainer, meId])
  return people
}

/** Adds or removes a participant; the last one cannot be removed — somebody has to train. */
export function toggleParticipant(chosen: number[], id: number): number[] {
  if (!chosen.includes(id)) return [...chosen, id]
  const next = chosen.filter(x => x !== id)
  return next.length > 0 ? next : chosen
}

interface Props {
  meId: number
  people: AdminUser[]
  chosen: number[]
  onToggle: (id: number) => void
}

/** «Кто тренируется»: «Я» and, for the trainer, the clients. */
export default function ParticipantChips({ meId, people, chosen, onToggle }: Props) {
  return (
    <div className="live-chips live-chips--people">
      {[{ id: meId, first_name: 'Я' }, ...people].map(p => (
        <button
          key={p.id}
          type="button"
          className={`live-chip-btn live-chip-btn--big${chosen.includes(p.id) ? ' is-on' : ''}`}
          aria-pressed={chosen.includes(p.id)}
          onClick={() => onToggle(p.id)}
        >{p.first_name}</button>
      ))}
    </div>
  )
}
