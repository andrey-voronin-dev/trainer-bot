import { useEffect, useRef, useState } from 'react'
import { api, errorText } from '../../api/client'
import type { AvailabilityResponse, Booking } from '../../api/types'
import { addDays, dayTitle, shortDayTitle } from '../../lib/calendar'
import { dative, daySlots, sameSlot, utcDatesOf } from '../../lib/slots'
import { confirmAction, tg } from '../../lib/telegram'
import { daysBetween, mskDate, mskTime, utc } from '../../lib/time'
import DayStrip from '../DayStrip'

interface Props {
  trainerName: string | null
  /** Opened from «Записаться на этот день»: that day chosen. */
  bookDay?: string | null
}

const DAYS_AHEAD = 30

/** «Запись» of a client (CL12): days, the hours of the day — taken ones crossed out, your own
 *  marked —, «Записаться» for the chosen hour, «Мои записи» with «Отменить». */
export default function BookingTab({ trainerName, bookDay }: Props) {
  const today = mskDate()
  // a day picked further ahead in the calendar widens the row up to it
  const ahead = bookDay && bookDay >= today ? daysBetween(today, bookDay) + 1 : 0
  const days = Array.from({ length: Math.max(DAYS_AHEAD, ahead) }, (_, i) => addDays(today, i))
  const [day, setDay] = useState(bookDay && days.includes(bookDay) ? bookDay : today)
  const [taken, setTaken] = useState<string[]>([])
  const [hours, setHours] = useState<{ start: number; end: number } | null>(null)
  const [mine, setMine] = useState<Booking[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function loadMine() {
    api.get<Booking[]>('/api/bookings/my').then(setMine).catch(() => {})
  }

  /** The day shown now: an answer for a day already left behind is dropped. */
  const shownDay = useRef(day)

  function loadDay(d: string) {
    shownDay.current = d
    Promise.all(utcDatesOf(d).map(date => api.get<AvailabilityResponse>(`/api/bookings/availability?date=${date}`)))
      .then(list => {
        if (shownDay.current !== d) return
        setTaken(list.flatMap(a => a.booked_slots))
        setHours({ start: list[0].working_hours_start, end: list[0].working_hours_end })
      })
      .catch(e => { if (shownDay.current === d) setError(errorText(e)) })
  }

  useEffect(loadMine, [])
  useEffect(() => { setChosen(null); loadDay(day) }, [day])

  async function book() {
    if (!chosen) return
    setBusy(true)
    setError('')
    try {
      const booking = await api.post<Booking>('/api/bookings', { slot_time: chosen + 'Z' })
      tg?.HapticFeedback?.notificationOccurred('success')
      setMine(prev => [...prev, booking].sort((a, b) => a.slot_time.localeCompare(b.slot_time)))
      setChosen(null)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Ошибка'
      setError(message.startsWith('409') ? 'Это время только что заняли — выбери другое' : errorText(e))
      setChosen(null)
    } finally {
      setBusy(false)
      loadDay(day)
    }
  }

  async function cancel(b: Booking) {
    const when = `${shortDayTitle(mskDate(b.slot_time))}, ${mskTime(b.slot_time)}`
    if (!(await confirmAction(`Отменить запись на ${when}?`))) return
    try {
      await api.delete(`/api/bookings/${b.id}`)
      setMine(prev => prev.filter(x => x.id !== b.id))
      loadDay(day)
    } catch (e) {
      setError(errorText(e))
    }
  }

  const slots = hours ? daySlots(day, hours.start, hours.end) : []
  const now = Date.now()

  return (
    <div className="bk">
      <header>
        <h1 className="t-h1">{trainerName ? `Запись к ${dative(trainerName)}` : 'Запись к тренеру'}</h1>
        <p className="t-s">время московское</p>
      </header>

      <DayStrip days={days} today={today} selected={day} onPick={d => { setDay(d); setError('') }} />

      <section className="sc-day">
        <span className="t-l">{dayTitle(day, today)}</span>
        <div className="sc-grid">
          {slots.map(slot => {
            const time = mskTime(slot)
            const isMine = mine.some(b => sameSlot(b.slot_time, slot))
            const busySlot = !isMine && taken.some(t => sameSlot(t, slot))
            const past = utc(slot).getTime() < now
            const cls = ['sc-slot', 't-c4', 'n', 'n32']
            if (isMine) cls.push('is-mine')
            else if (busySlot || past) cls.push('is-busy')
            return (
              <button
                key={slot}
                type="button"
                className={cls.join(' ')}
                aria-pressed={chosen === slot}
                aria-label={isMine ? `${time} — твоя запись` : busySlot ? `${time} — занято` : time}
                disabled={isMine || busySlot || past}
                onClick={() => setChosen(c => (c === slot ? null : slot))}
              >{time}</button>
            )
          })}
          {hours && slots.length === 0 && <p className="t-s">В этот день записи нет</p>}
        </div>
      </section>

      {error && <p className="t-err" role="alert">{error}</p>}
      <button type="button" className="t-main" disabled={!chosen || busy} onClick={book}>
        {busy ? 'Записываю…' : 'Записаться'}
      </button>

      {mine.length > 0 && (
        <section className="bk-mine" aria-label="Мои записи">
          <span className="t-l">Мои записи</span>
          {mine.map(b => (
            <div key={b.id} className="bk-row t-c4">
              <span className="n n32">{mskTime(b.slot_time)}</span>
              <span className="t-bs" style={{ flex: 1 }}>{shortDayTitle(mskDate(b.slot_time))}</span>
              <button type="button" className="t-lk t-lk--danger" onClick={() => cancel(b)}>Отменить</button>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
