import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client'
import type {
  AdminBookingSlot, Booking, ExerciseDictionary, Goal, LiveWorkout, User, WorkoutSession,
} from '../../api/types'
import {
  addDays, dayNumber, dayTitle, monthGrid, monthStart, monthTitle, mondayOf, sameMonth, shortDate, weekDays, WEEKDAYS,
} from '../../lib/calendar'
import { tg } from '../../lib/telegram'
import { mskDate, mskTime } from '../../lib/time'
import { barWidth, kindOf, KIND_COLORS, KIND_NAMES, workoutSummary, workoutTitle } from '../../lib/workouts'
import { ArrowIcon, BackIcon, ForwardIcon, PlusIcon } from '../Icons'
import StreakCard from './StreakCard'
import WorkoutSheet from './WorkoutSheet'

interface Props {
  user: User
  live: LiveWorkout | null
  /** Bumped when workouts changed elsewhere (one finished, one deleted): everything reloads. */
  version: number
  onStart: () => void
  /** «Записать клиента» / «Записаться на этот день». */
  onBook: (day: string) => void
}

interface Book { day: string; time: string; who: string }

const SWIPE_PX = 50

/** «Тренировка» (TR01, CL01): the streak and the goal of the week; the calendar of a week or a
 *  month with a bar per day in the colour of the kind and, under it, whom the day is booked
 *  with; a tap shows the day below, a second one opens the workout. «Начать» stays over it. */
export default function TrainTab({ user, live, version, onStart, onBook }: Props) {
  const today = mskDate()
  const trainer = user.is_admin
  const [goal, setGoal] = useState<Goal | null>(() => api.peek<Goal>('/api/goal') ?? null)
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(null)
  const [view, setView] = useState<'week' | 'month'>('week')
  const [weekOffset, setWeekOffset] = useState(0)
  const [monthOffset, setMonthOffset] = useState(0)
  const [selected, setSelected] = useState(today)
  const [sessions, setSessions] = useState<WorkoutSession[]>([])
  const [books, setBooks] = useState<Book[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [changed, setChanged] = useState(0)  // a workout was edited or deleted in its sheet
  const goalRequest = useRef(0)

  const week = view === 'week'
  const firstOfMonth = monthStart(today, monthOffset)
  const days = week ? weekDays(addDays(mondayOf(today), 7 * weekOffset)) : monthGrid(firstOfMonth)
  const start = days[0]
  const end = days[days.length - 1]

  useEffect(() => {
    api.get<Goal>('/api/goal').then(setGoal).catch(() => {})
  }, [version, changed])

  useEffect(() => {
    if (goal) api.remember('/api/goal', goal)
  }, [goal])

  useEffect(() => {
    api.get<ExerciseDictionary>('/api/exercises').then(setDictionary).catch(() => {})
  }, [])

  useEffect(() => {
    let alive = true
    api.get<WorkoutSession[]>(`/api/sessions/range?start=${start}&end=${end}`)
      .then(list => { if (alive) setSessions(list) })
      .catch(() => {})
    return () => { alive = false }
  }, [start, end, version, changed])

  useEffect(() => {
    let alive = true
    const toBooks = (list: { slot_time: string; who: string }[]) =>
      list.map(b => ({ day: mskDate(b.slot_time), time: mskTime(b.slot_time), who: b.who }))
    if (trainer) {
      // the server takes UTC dates: a slot after midnight in Moscow is the day before in UTC
      api.get<AdminBookingSlot[]>(`/api/admin/bookings/monthly?start=${addDays(start, -1)}&end=${end}`)
        .then(list => { if (alive) setBooks(toBooks(list.map(b => ({ slot_time: b.slot_time, who: b.first_name })))) })
        .catch(() => {})
    } else {
      const who = user.trainer_name || 'Тренер'
      api.get<Booking[]>('/api/bookings/my?include_past=true')
        .then(list => { if (alive) setBooks(toBooks(list.map(b => ({ slot_time: b.slot_time, who })))) })
        .catch(() => {})
    }
    return () => { alive = false }
  }, [trainer ? `${start}..${end}` : '', version])

  const byDay = useMemo(() => {
    const map = new Map<string, { trains: WorkoutSession[]; books: Book[] }>()
    const at = (day: string) => {
      if (!map.has(day)) map.set(day, { trains: [], books: [] })
      return map.get(day)!
    }
    for (const s of sessions) at(mskDate(s.started_at)).trains.push(s)
    for (const b of books) at(b.day).books.push(b)
    for (const v of map.values()) v.books.sort((a, b) => a.time.localeCompare(b.time))
    return map
  }, [sessions, books])

  async function changeGoal(next: number) {
    if (!goal) return
    tg?.HapticFeedback?.selectionChanged()
    const before = goal
    setGoal({ ...goal, goal: next })
    const request = ++goalRequest.current
    const saved = await api.put<Goal>('/api/goal', { goal: next }).catch(() => null)
    if (request !== goalRequest.current) return
    if (saved) setGoal(saved)
    else {
      // not saved: what the server has comes back, so the screen does not pretend
      tg?.HapticFeedback?.notificationOccurred('error')
      const current = await api.get<Goal>('/api/goal').catch(() => before)
      if (request === goalRequest.current) setGoal(current)
    }
  }

  // ── Moving through weeks and months ─────────────────────────────────

  function go(step: number) {
    tg?.HapticFeedback?.selectionChanged()
    setOpenId(null)
    if (week) {
      const monday = addDays(mondayOf(today), 7 * (weekOffset + step))
      setWeekOffset(o => o + step)
      setSelected(weekDays(monday).includes(today) ? today : monday)
    } else {
      const first = monthStart(today, monthOffset + step)
      setMonthOffset(o => o + step)
      setSelected(sameMonth(first, today) ? today : first)
    }
  }

  function show(next: 'week' | 'month') {
    setView(next)
    setWeekOffset(0)
    setMonthOffset(0)
    setSelected(today)
    setOpenId(null)
  }

  /** A first tap shows the day below; a second one on a day with a workout opens it. */
  function pick(day: string) {
    const trains = byDay.get(day)?.trains ?? []
    if (day === selected && trains.length > 0) setOpenId(trains[0].id)
    else setSelected(day)
  }

  const swipe = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const swipeProps = {
    onPointerDown: (e: React.PointerEvent) => { swipe.current = { x: e.clientX, y: e.clientY }; swiped.current = false },
    onPointerUp: (e: React.PointerEvent) => {
      const from = swipe.current
      swipe.current = null
      if (!from) return
      const dx = e.clientX - from.x
      const dy = e.clientY - from.y
      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
        swiped.current = true
        go(dx < 0 ? 1 : -1)
      }
    },
    onPointerCancel: () => { swipe.current = null },
    // the finger that swiped does not also tap a day
    onClickCapture: (e: React.MouseEvent) => {
      if (swiped.current) { e.stopPropagation(); swiped.current = false }
    },
  }

  // ── Header of the calendar ──────────────────────────────────────────

  const weekName = weekOffset === 0 ? 'Эта неделя' : weekOffset === -1 ? 'Прошлая неделя' : weekOffset === 1 ? 'Следующая неделя' : 'Неделя'
  const rangeTitle = week ? weekName : monthTitle(firstOfMonth)
  const rangeSub = week
    ? `${shortDate(start)} — ${shortDate(end)}`
    : monthOffset === 0 ? 'этот месяц' : monthOffset < 0 ? 'прошлое' : 'вперёд'

  function dayCell(day: string, i: number) {
    const info = byDay.get(day)
    const trains = info?.trains ?? []
    // the bar: a strength workout if there is one, else the first of the day
    const bar = trains.find(t => kindOf(t) === 'strength') ?? trains[0]
    const isToday = day === today
    const isSelected = day === selected
    const outside = !week && !sameMonth(day, firstOfMonth)
    const cls = ['hc-day', week ? 'hc-day--week' : 'hc-day--month']
    if (isSelected) cls.push('is-selected')
    if (isToday) cls.push('is-now')
    if (outside) cls.push('is-outside')
    const letters = [...new Set((info?.books ?? []).map(b => b.who.charAt(0).toUpperCase()))]
    return (
      <button
        key={day}
        type="button"
        className={cls.join(' ')}
        aria-pressed={isSelected}
        aria-label={dayTitle(day, today).toLowerCase()}
        onClick={() => pick(day)}
      >
        {week && <span className="t-l hc-wd">{WEEKDAYS[i]}</span>}
        <span className={week ? 'n n24' : 'hc-num'}>{dayNumber(day)}</span>
        <span className={`sg hc-track${bar || week ? ' is-on' : ''}${isToday ? ' is-now' : ''}`}>
          {bar && (
            <span
              className="sg hc-fill"
              data-kind={kindOf(bar)}
              style={{ width: `${barWidth(bar)}%`, background: KIND_COLORS[kindOf(bar)] }}
            />
          )}
        </span>
        <span className="hc-letters">{letters.map(l => <span key={l}>{l}</span>)}</span>
      </button>
    )
  }

  const info = byDay.get(selected)
  const trains = info?.trains ?? []
  const dayBooks = info?.books ?? []
  const past = selected < today
  const emptyText = past ? 'Тренировки не было' : selected === today ? 'Пока ничего' : 'Ничего не запланировано'
  const open = openId !== null ? sessions.find(s => s.id === openId) ?? null : null

  return (
    <div className="home">
      <StreakCard goal={goal} today={today} onChange={changeGoal} />

      <section className="hc" aria-label="Расписание">
        <div className="hc-head">
          <div className="hc-nav">
            <button type="button" className="hc-arrow t-c4" aria-label={week ? 'Прошлая неделя' : 'Прошлый месяц'} onClick={() => go(-1)}>
              <BackIcon size={18} />
            </button>
            <span className="hc-range">
              <span className="t-bs">{rangeTitle}</span>
              <span className="t-s t-tn">{rangeSub}</span>
            </span>
            <button type="button" className="hc-arrow t-c4" aria-label={week ? 'Следующая неделя' : 'Следующий месяц'} onClick={() => go(1)}>
              <ForwardIcon size={18} />
            </button>
          </div>
          <div className="hc-views t-c4" role="radiogroup" aria-label="Вид">
            <button type="button" role="radio" aria-checked={week} onClick={() => show('week')}>Неделя</button>
            <button type="button" role="radio" aria-checked={!week} onClick={() => show('month')}>Месяц</button>
          </div>
        </div>

        <div className="hc-swipe" {...swipeProps}>
          {!week && (
            <div className="hc-grid hc-grid--labels t-l" aria-hidden="true">
              {WEEKDAYS.map(d => <span key={d}>{d}</span>)}
            </div>
          )}
          <div className={`hc-grid${week ? ' hc-grid--week' : ''}`}>{days.map(dayCell)}</div>
        </div>

        <div className="hc-legend t-s" aria-hidden="true">
          {(['strength', 'boxing', 'other'] as const).map(k => (
            <span key={k} className="hc-key"><i style={{ background: KIND_COLORS[k] }} />{KIND_NAMES[k]}</span>
          ))}
        </div>

        <div className="hc-brief t-c4" aria-live="polite">
          <span className="t-bs">{dayTitle(selected, today)}</span>
          {trains.map(t => (
            <span key={t.id} className="hc-item">
              <span className="t-b">{workoutTitle(t, dictionary)}</span>
              <span className="t-s t-tn">{workoutSummary(t)}</span>
            </span>
          ))}
          {dayBooks.map((b, i) => (
            <span key={`${b.time}-${i}`} className="hc-book">
              <span className="t-bs t-tn">{b.time}</span>
              <span className="t-b">{b.who}</span>
            </span>
          ))}
          {trains.length === 0 && dayBooks.length === 0 && <span className="t-s">{emptyText}</span>}
          {trains.length > 0 && (
            <button type="button" className="t-lk" onClick={() => setOpenId(trains[0].id)}>
              Открыть тренировку<ArrowIcon size={16} />
            </button>
          )}
          {!past && (
            <button type="button" className="t-lk" onClick={() => onBook(selected)}>
              <PlusIcon size={14} />{trainer ? 'Записать клиента на этот день' : 'Записаться на этот день'}
            </button>
          )}
        </div>
      </section>

      <div className="home-go">
        <button
          type="button"
          className="home-go__btn"
          aria-label={live ? `Продолжить, начата ${mskTime(live.started_at)}` : undefined}
          onClick={onStart}
        >
          <span className="home-go__text">
            <span className="t-h1">{live ? 'Продолжить' : 'Начать'}</span>
            {live && <span className="home-go__sub">начата {mskTime(live.started_at)}</span>}
          </span>
          <ArrowIcon size={28} />
        </button>
      </div>

      {open && (
        <WorkoutSheet
          session={open}
          title={workoutTitle(open, dictionary)}
          day={mskDate(open.started_at)}
          onChanged={() => setChanged(n => n + 1)}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  )
}
