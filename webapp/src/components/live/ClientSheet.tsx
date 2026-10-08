import { useState } from 'react'
import type { AdminBookingSlot, AdminUser } from '../../api/types'
import { normalize } from '../../lib/dictionary'
import { dayMonth, mskTime } from '../../lib/time'
import { SearchIcon } from '../Icons'
import Sheet from './Sheet'

interface Props {
  people: AdminUser[]  // everyone but the trainer
  booked: AdminBookingSlot[]  // today's bookings, in time order
  chosen: number | null
  onPick: (id: number | null) => void
  onClose: () => void
  title?: string  // «Кого записать на 18:00» in the trainer's schedule
}

/** «С кем тренируешься» (TR03): a search, those booked today with their time, then everyone
 *  else — the ones who trained lately first, with the date («30.09 последняя»). */
export default function ClientSheet({ people, booked, chosen, onPick, onClose, title = 'С кем тренируешься' }: Props) {
  const [query, setQuery] = useState('')
  const matches = (name: string) => !query.trim() || normalize(name).includes(normalize(query))
  const bookedIds = new Set(booked.map(b => b.user_id))
  const today = booked.filter(b => matches(b.first_name))
  const rest = people
    .filter(p => !bookedIds.has(p.id) && matches(p.first_name))
    .sort((a, b) => (b.last_done ?? '').localeCompare(a.last_done ?? '') || a.first_name.localeCompare(b.first_name, 'ru'))

  const row = (id: number, name: string, right: React.ReactNode) => (
    <button
      key={id}
      type="button"
      className={`t-row${chosen === id ? ' is-on' : ''}`}
      aria-pressed={chosen === id}
      onClick={() => onPick(id)}
    >
      <span className="t-bs" style={{ flex: 1 }}>{name}</span>
      {right}
    </button>
  )

  return (
    <Sheet title={title} onClose={onClose} tall>
      <label className="t-search">
        <span><SearchIcon size={20} /></span>
        <input
          type="text"
          placeholder="Имя клиента"
          aria-label="Поиск клиента"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      </label>
      {chosen !== null && (
        <button type="button" className="t-row" style={{ color: 'var(--hint)' }} onClick={() => onPick(null)}>
          <span className="t-bs">Без клиента</span>
        </button>
      )}
      {today.length > 0 && (
        <>
          <span className="t-l">Сегодня записаны</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {today.map(b => row(b.user_id, b.first_name, <span className="n n24">{mskTime(b.slot_time)}</span>))}
          </div>
        </>
      )}
      <span className="t-l">Все клиенты</span>
      <div className="t-sheet__body">
        {rest.map(p => row(p.id, p.first_name, p.last_done ? (
          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
            <span className="n n24">{dayMonth(p.last_done)}</span>
            <span className="t-s">последняя</span>
          </span>
        ) : <span className="t-s">тренировок не было</span>))}
        {rest.length === 0 && today.length === 0 && <p className="t-s">Никого нет</p>}
      </div>
    </Sheet>
  )
}
