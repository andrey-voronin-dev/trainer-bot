import { useEffect, useState } from 'react'
import { api, errorText } from '../../api/client'
import type { AdminBookingSlot, AdminUser, AvailabilityResponse } from '../../api/types'
import { addDays, dayTitle } from '../../lib/calendar'
import { daySlots, sameSlot } from '../../lib/slots'
import { tg } from '../../lib/telegram'
import { daysBetween, mskDate, mskTime, utc } from '../../lib/time'
import DayStrip from '../DayStrip'
import ClientSheet from '../live/ClientSheet'
import Sheet from '../live/Sheet'

interface Props {
  today: string
  initialDay?: string | null
  people: AdminUser[]  // everyone the trainer can book, with when they last trained
  /** «Записать» from a client's card: a free hour books this client without asking whom. */
  client?: { id: number; name: string } | null
  onClientDone?: () => void
}

const DAYS_AHEAD = 30

/** «Расписание» of the trainer (TR17): days with the letters of whoever is booked, the hours of
 *  the day; a free hour at once asks «Кого записать на ЧЧ:ММ», a booked one offers to cancel. */
export default function Schedule({ today, initialDay, people, client = null, onClientDone }: Props) {
  // a day picked further ahead in the calendar widens the row up to it
  const ahead = initialDay && initialDay >= today ? daysBetween(today, initialDay) + 1 : 0
  const days = Array.from({ length: Math.max(DAYS_AHEAD, ahead) }, (_, i) => addDays(today, i))
  const [day, setDay] = useState(initialDay && days.includes(initialDay) ? initialDay : today)
  const [bookings, setBookings] = useState<AdminBookingSlot[]>([])
  const [hours, setHours] = useState<{ start: number; end: number } | null>(null)
  const [picking, setPicking] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<AdminBookingSlot | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function load() {
    // the server takes UTC dates: an hour after midnight in Moscow is the day before in UTC
    api.get<AdminBookingSlot[]>(`/api/admin/bookings/monthly?start=${addDays(today, -1)}&end=${days[days.length - 1]}`)
      .then(setBookings)
      .catch(() => {})
  }

  useEffect(() => {
    load()
    api.get<AvailabilityResponse>(`/api/bookings/availability?date=${today}`)
      .then(a => setHours({ start: a.working_hours_start, end: a.working_hours_end }))
      .catch(() => {})
  }, [])

  const letters = new Map<string, string[]>()
  for (const b of [...bookings].sort((a, z) => a.slot_time.localeCompare(z.slot_time))) {
    const d = mskDate(b.slot_time)
    const l = b.first_name.charAt(0).toUpperCase()
    const list = letters.get(d) ?? []
    if (!list.includes(l)) list.push(l)
    letters.set(d, list)
  }

  async function book(userId: number | null, slot = picking) {
    if (userId === null || !slot) return
    setBusy(true)
    setError('')
    try {
      await api.post('/api/admin/bookings', { user_id: userId, slot_time: slot + 'Z' })
      tg?.HapticFeedback?.notificationOccurred('success')
      setPicking(null)
      load()
      onClientDone?.()
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Ошибка'
      setError(message.startsWith('409') ? 'Это время уже занято' : errorText(e))
      setPicking(null)
      load()
    } finally {
      setBusy(false)
    }
  }

  async function cancel() {
    if (!cancelling) return
    setBusy(true)
    try {
      await api.delete(`/api/admin/bookings/${cancelling.booking_id}`)
      tg?.HapticFeedback?.notificationOccurred('warning')
      setCancelling(null)
      load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const slots = hours ? daySlots(day, hours.start, hours.end) : []
  const now = Date.now()

  return (
    <div className="sc">
      {client && (
        <div className="lw-status t-c6 sc-for">
          <span className="t-bs" style={{ flex: 1 }}>Записываю: {client.name} — выбери час</span>
          <button type="button" className="lw-status__btn t-c4" onClick={onClientDone}>Отмена</button>
        </div>
      )}
      <DayStrip days={days} today={today} selected={day} onPick={d => { setDay(d); setError('') }} letters={letters} />
      <section className="sc-day">
        <span className="t-l">{dayTitle(day, today)}</span>
        {error && <p className="t-err" role="alert">{error}</p>}
        <div className="sc-grid">
          {slots.map(slot => {
            const time = mskTime(slot)
            const booking = bookings.find(b => sameSlot(b.slot_time, slot))
            const past = utc(slot).getTime() < now
            if (booking) {
              return (
                <button
                  key={slot}
                  type="button"
                  className="sc-slot is-booked t-c4"
                  aria-label={past ? `${time} — ${booking.first_name}` : `${time} — ${booking.first_name}, отменить запись`}
                  disabled={past}  // a session that has been is not cancelled
                  onClick={() => setCancelling(booking)}
                >
                  <span className="n n32">{time}</span>
                  <span className="t-bs">{booking.first_name}</span>
                </button>
              )
            }
            return (
              <button
                key={slot}
                type="button"
                className="sc-slot t-c4"
                aria-label={client ? `записать: ${client.name}, ${time}` : `записать клиента на ${time}`}
                disabled={past}
                onClick={() => (client ? (busy ? undefined : book(client.id, slot)) : setPicking(slot))}
              >
                <span className="n n32">{time}</span>
              </button>
            )
          })}
        </div>
      </section>

      {picking && (
        <ClientSheet
          title={`Кого записать на ${mskTime(picking)}`}
          people={people}
          booked={[]}
          chosen={null}
          onPick={id => { if (!busy) book(id) }}
          onClose={() => setPicking(null)}
        />
      )}

      {cancelling && (
        <Sheet
          title="Отменить запись?"
          subtitle={`${cancelling.first_name} · ${mskTime(cancelling.slot_time)}, ${dayTitle(mskDate(cancelling.slot_time), today).toLowerCase()}`}
          onClose={() => setCancelling(null)}
          noClose
        >
          <button type="button" className="t-second" style={{ color: 'var(--danger)' }} disabled={busy} onClick={cancel}>
            {busy ? 'Отменяю…' : 'Отменить запись'}
          </button>
          <button type="button" className="t-second" onClick={() => setCancelling(null)}>Оставить</button>
        </Sheet>
      )}
    </div>
  )
}
