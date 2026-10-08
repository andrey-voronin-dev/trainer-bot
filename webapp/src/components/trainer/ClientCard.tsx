import { useEffect, useState, type CSSProperties } from 'react'
import { api } from '../../api/client'
import type { Booking, ClientOverview, ExerciseDictionary, SessionsListResponse, WorkoutSession } from '../../api/types'
import { shortDate, shortDayTitle } from '../../lib/calendar'
import { plural } from '../../lib/plural'
import { formatNumber } from '../../lib/sets'
import { mskDate, mskTime } from '../../lib/time'
import { changeColor, signed } from '../../lib/weight'
import { workoutTitle } from '../../lib/workouts'
import Digits from '../Digits'
import { BackIcon, BarsIcon, ChevronIcon, ForwardIcon, ScalesIcon } from '../Icons'
import WorkoutSheet from '../home/WorkoutSheet'
import StatsView from '../stats/StatsView'
import WeightView from '../weight/WeightView'

interface Props {
  client: ClientOverview
  dictionary: ExerciseDictionary | null
  onBack: () => void
  onChanged: () => void
  /** «Начать тренировку»: the start screen with this client chosen. */
  onStart?: () => void
  /** «Записать»: the schedule, where a free hour books this client. */
  onBook: () => void
}

const PAGE = 5

/** A client's card (TR18): the streak, the week, weight and its change; the last workouts (a tap
 *  opens one), the bookings ahead; «Статистика» and «Вес» of the client. */
export default function ClientCard({ client, dictionary, onBack, onChanged, onStart, onBook }: Props) {
  const prefix = `/api/admin/clients/${client.id}`
  const [sessions, setSessions] = useState<WorkoutSession[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [bookings, setBookings] = useState<Booking[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [view, setView] = useState<'card' | 'stats' | 'weight'>('card')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    api.get<SessionsListResponse>(`${prefix}/sessions?limit=${PAGE}&offset=0`)
      .then(d => { setSessions(d.sessions); setHasMore(d.has_more) })
      .catch(() => {})
    api.get<Booking[]>(`${prefix}/bookings`).then(setBookings).catch(() => {})
  }, [prefix, version])

  function more() {
    api.get<SessionsListResponse>(`${prefix}/sessions?limit=${PAGE}&offset=${sessions.length}`)
      .then(d => { setSessions(prev => [...prev, ...d.sessions.filter(s => !prev.some(p => p.id === s.id))]); setHasMore(d.has_more) })
      .catch(() => {})
  }

  if (view === 'stats') return <StatsView apiPrefix={prefix} title={`${client.first_name} · статистика`} onBack={() => setView('card')} />
  if (view === 'weight') {
    return (
      <WeightView
        apiPrefix={prefix}
        title={`${client.first_name} · вес`}
        canAdd={false}
        onBack={() => setView('card')}
        onChanged={onChanged}
      />
    )
  }

  const open = sessions.find(s => s.id === openId) ?? null
  const g = client.goal
  const change = client.weight_week
  return (
    <div className="cc">
      <header className="t-head" style={{ justifyContent: 'flex-start' }}>
        <button type="button" className="t-ib" aria-label="Назад к клиентам" onClick={onBack}><BackIcon size={20} /></button>
        <h1 className="t-h1">{client.first_name}</h1>
      </header>

      <section className="cc-top t-c6" aria-label="Неделя и вес">
        <span className="cc-cell">
          <Digits value={g.streak} cells={2} className="tb n64" style={{ color: 'var(--accent)', '--g': 'var(--g-amber)' } as CSSProperties} />
          <span className="t-l">{plural(g.streak, ['неделя', 'недели', 'недель'])} подряд</span>
        </span>
        <span className="cc-cell">
          <span className="hs-frac cc-frac" style={{ color: 'var(--text)', '--g': 'var(--g-white)' } as CSSProperties}>
            <Digits value={g.done} cells={1} className="tb" />
            <span className="hs-slash"><i aria-hidden="true">/</i><Digits value={g.goal} cells={1} className="tb" /></span>
          </span>
          <span className="t-l">на этой неделе</span>
        </span>
        <span className="cc-cell">
          {client.weight_kg !== null
            ? <Digits value={client.weight_kg.toFixed(1)} cells={3} className="tb n64" label={`${formatNumber(client.weight_kg)} кг`} />
            : <span className="n n64 wv-none">—</span>}
          <span className="t-l">{client.weight_date ? `кг · ${shortDate(client.weight_date)}` : 'вес'}</span>
        </span>
        <span className="cc-cell">
          {change !== null ? (
            <span className="wv-change" style={{ color: changeColor(change), '--g': Math.abs(change) >= 0.2 ? 'var(--g-green)' : 'var(--g-white)' } as CSSProperties}>
              {signed(change).sign === '+' && <i aria-hidden="true">+</i>}
              <Digits value={(signed(change).sign === '-' ? '-' : '') + signed(change).digits} className="tb n64" />
            </span>
          ) : <span className="n n64 wv-none">—</span>}
          <span className="t-l">за неделю</span>
        </span>
      </section>

      <section className="cc-list" aria-label="Тренировки">
        <span className="t-l">Тренировки</span>
        {sessions.length === 0 && <p className="t-s">Тренировок пока нет</p>}
        {sessions.map(s => (
          <button key={s.id} type="button" className="cc-row t-c4" onClick={() => setOpenId(s.id)}>
            <span className="n n24 cc-row__at">{shortDate(mskDate(s.started_at))}</span>
            <span className="t-bs cc-row__what">{workoutTitle(s, dictionary).replace(/^Силовая · /, '')}</span>
            <ForwardIcon size={18} />
          </button>
        ))}
        {hasMore && (
          <button type="button" className="t-toggle" onClick={more}><ChevronIcon open={false} size={16} />Показать ещё</button>
        )}
      </section>

      {bookings.length > 0 && (
        <section className="cc-list" aria-label="Записи">
          <span className="t-l">Записи</span>
          {bookings.map(b => (
            <div key={b.id} className="cc-row cc-row--view t-c4">
              <span className="n n24 cc-row__at">{mskTime(b.slot_time)}</span>
              <span className="t-bs cc-row__what">{shortDayTitle(mskDate(b.slot_time))}</span>
            </div>
          ))}
        </section>
      )}

      <div className="cc-do">
        {onStart && <button type="button" className="t-main" onClick={onStart}>Начать тренировку</button>}
        <button type="button" className="t-second" onClick={onBook}>Записать</button>
      </div>

      <div className="cc-go">
        <button type="button" className="t-second ic" onClick={() => setView('stats')}><BarsIcon size={20} />Статистика</button>
        <button type="button" className="t-second ic" onClick={() => setView('weight')}><ScalesIcon size={20} />Вес</button>
      </div>

      {open && (
        <WorkoutSheet
          session={open}
          title={workoutTitle(open, dictionary)}
          day={mskDate(open.started_at)}
          apiPrefix={prefix}
          onChanged={() => { setVersion(v => v + 1); onChanged() }}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  )
}
