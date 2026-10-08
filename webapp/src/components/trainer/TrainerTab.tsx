import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { AdminUser, ClientOverview, ExerciseDictionary, Goal } from '../../api/types'
import { shortDate } from '../../lib/calendar'
import { plural } from '../../lib/plural'
import { tg } from '../../lib/telegram'
import { mskDate } from '../../lib/time'
import { changeColor, signed } from '../../lib/weight'
import { KIND_NAMES, nameByGroups } from '../../lib/workouts'
import { ForwardIcon, MinusIcon, PlusIcon } from '../Icons'
import { MAX_GOAL } from '../home/StreakCard'
import ClientCard from './ClientCard'
import Schedule from './Schedule'

interface Props {
  meId: number
  /** Opened from «Записать клиента на этот день»: the schedule of that day. */
  bookDay?: string | null
  /** «Начать тренировку» in a client's card. */
  onStartWith?: (clientId: number) => void
}

/** «Тренер» (TR16, TR17): clients — weight, its weekly change, the last workout, the weekly goal
 *  with ± — and the schedule. A client opens their card (TR18). */
export default function TrainerTab({ meId, bookDay, onStartWith }: Props) {
  const today = mskDate()
  const [mode, setMode] = useState<'clients' | 'schedule'>(bookDay ? 'schedule' : 'clients')
  const [clients, setClients] = useState<ClientOverview[] | null>(null)
  const [people, setPeople] = useState<AdminUser[]>([])
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  // «Записать» in a client's card: the schedule, where a free hour books this client at once
  const [booking, setBooking] = useState<{ id: number; name: string } | null>(null)
  const goalRequests = useRef<Record<number, number>>({})

  function load() {
    api.get<ClientOverview[]>('/api/admin/clients').then(setClients).catch(() => setClients([]))
  }

  useEffect(() => {
    load()
    api.get<AdminUser[]>('/api/admin/users').then(list => setPeople(list.filter(u => u.id !== meId))).catch(() => {})
    api.get<ExerciseDictionary>('/api/exercises').then(setDictionary).catch(() => {})
  }, [])

  async function changeGoal(client: ClientOverview, goal: number) {
    tg?.HapticFeedback?.selectionChanged()
    const request = (goalRequests.current[client.id] ?? 0) + 1
    goalRequests.current[client.id] = request
    setClients(prev => prev?.map(c => (c.id === client.id ? { ...c, goal: { ...c.goal, goal } } : c)) ?? null)
    const saved = await api.put<Goal>(`/api/admin/clients/${client.id}/goal`, { goal }).catch(() => null)
    if (request !== goalRequests.current[client.id]) return
    if (saved) setClients(prev => prev?.map(c => (c.id === client.id ? { ...c, goal: saved } : c)) ?? null)
    else {
      // not saved: what the server has comes back, so the screen does not pretend
      tg?.HapticFeedback?.notificationOccurred('error')
      load()
    }
  }

  const open = clients?.find(c => c.id === openId)
  if (open) {
    return (
      <ClientCard
        client={open}
        dictionary={dictionary}
        onBack={() => setOpenId(null)}
        onChanged={load}
        onStart={onStartWith ? () => onStartWith(open.id) : undefined}
        onBook={() => { setBooking({ id: open.id, name: open.first_name }); setMode('schedule'); setOpenId(null) }}
      />
    )
  }

  function lastLine(c: ClientOverview): string | null {
    const w = c.last_workout
    if (!w) return null
    const what = w.kind === 'strength' ? nameByGroups(w.exercises, dictionary) || KIND_NAMES.strength : KIND_NAMES[w.kind]
    return `Последняя: ${shortDate(w.date)} · ${what}`
  }

  return (
    <div className="tt">
      <header className="t-head">
        <h1 className="t-h1">Тренер</h1>
        <div className="hc-views t-c4" role="radiogroup" aria-label="Раздел">
          <button type="button" role="radio" aria-checked={mode === 'clients'} onClick={() => { setMode('clients'); setBooking(null) }}>Клиенты</button>
          <button type="button" role="radio" aria-checked={mode === 'schedule'} onClick={() => setMode('schedule')}>Расписание</button>
        </div>
      </header>

      {mode === 'schedule' && (
        <Schedule today={today} initialDay={bookDay} people={people} client={booking} onClientDone={() => setBooking(null)} />
      )}

      {mode === 'clients' && clients !== null && clients.length === 0 && <p className="t-s">Клиентов пока нет</p>}
      {mode === 'clients' && clients?.map(c => {
        const change = c.weight_week
        return (
          <section key={c.id} className="tc t-c6" aria-label={c.first_name}>
            <button type="button" className="tc-name" aria-label={`Открыть: ${c.first_name}`} onClick={() => setOpenId(c.id)}>
              <span className="t-h2">{c.first_name}</span>
              <ForwardIcon size={18} />
            </button>
            <span className="tc-pair">
              <span className="tc-stat">
                <span className="n n32">{c.weight_kg !== null ? c.weight_kg.toFixed(1) : '—'}</span>
                <span className="t-l">вес</span>
              </span>
              <span className="tc-stat">
                <span className="n n32" style={{ color: changeColor(change) }}>
                  {change === null ? '—' : <>{signed(change).sign === '+' && <i className="tc-plus">+</i>}{signed(change).sign === '-' ? '-' : ''}{signed(change).digits}</>}
                </span>
                <span className="t-l">за неделю</span>
              </span>
            </span>
            {lastLine(c) && <span className="t-s">{lastLine(c)}</span>}
            <span className="tc-goal">
              <span className="tc-goal__text">
                <span className="t-l" style={{ color: 'var(--text)' }}>Цель в неделю</span>
                <span className="t-s">
                  {c.goal.streak > 0 ? `серия ${c.goal.streak} ${plural(c.goal.streak, ['неделя', 'недели', 'недель'])}` : 'серии нет'}
                  {' · '}на этой неделе {c.goal.done}
                </span>
              </span>
              <button type="button" className="hs-gb t-c4" aria-label="Цель меньше" disabled={c.goal.goal <= 1} onClick={() => changeGoal(c, c.goal.goal - 1)}>
                <MinusIcon size={18} />
              </button>
              <span className="n n32 tc-goal__n" aria-label={`цель: ${c.goal.goal}`}>{c.goal.goal}</span>
              <button type="button" className="hs-gb t-c4" aria-label="Цель больше" disabled={c.goal.goal >= MAX_GOAL} onClick={() => changeGoal(c, c.goal.goal + 1)}>
                <PlusIcon size={18} />
              </button>
            </span>
          </section>
        )
      })}
    </div>
  )
}
