import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type {
  BodyWeightEntry, Booking, ClientProfile, ExercisePR,
  SessionsListResponse, WeekStats, WorkoutSession,
} from '../api/types'
import { confirmAction } from '../lib/telegram'
import { BackIcon, CloseIcon, ForwardIcon } from './Icons'
import ExerciseProgressChart from './ExerciseProgressChart'
import PeriodCompare from './PeriodCompare'
import SessionCard from './SessionCard'

interface Props {
  clientId: number
  clientName: string
  onBack: () => void
}

const MSK = 'Europe/Moscow'
const TZ_OFFSET_MIN = 180

function utc(s: string) { return new Date(s.endsWith('Z') || s.includes('+') ? s : s + 'Z') }

function fmtDate(s: string | null): string {
  if (!s) return '—'
  return utc(s).toLocaleDateString('ru-RU', { timeZone: MSK, day: 'numeric', month: 'short', year: 'numeric' })
}

function fmtBooking(s: string): string {
  const d = utc(s)
  const date = d.toLocaleDateString('ru-RU', { timeZone: MSK, weekday: 'short', month: 'short', day: 'numeric' })
  const time = d.toLocaleTimeString('ru-RU', { timeZone: MSK, hour: '2-digit', minute: '2-digit' })
  return `${date}, ${time}`
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

export default function ClientPortfolio({ clientId, clientName, onBack }: Props) {
  const prefix = `/api/admin/clients/${clientId}`

  const [profile, setProfile] = useState<ClientProfile | null>(null)
  const [weekStats, setWeekStats] = useState<WeekStats | null>(null)
  const [weekOffset, setWeekOffset] = useState(0)
  const [sessions, setSessions] = useState<WorkoutSession[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [visibleCount, setVisibleCount] = useState(3)
  const [prs, setPrs] = useState<ExercisePR[]>([])
  const [weights, setWeights] = useState<BodyWeightEntry[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [selectedEx, setSelectedEx] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  async function loadAll() {
    setLoading(true)
    setError('')
    try {
      const [p, w, s, pr, bw, bk] = await Promise.all([
        api.get<ClientProfile>(`${prefix}/profile`),
        api.get<WeekStats>(`${prefix}/stats/week?week_offset=${weekOffset}&tz_offset=${TZ_OFFSET_MIN}`),
        api.get<SessionsListResponse>(`${prefix}/sessions?limit=10&offset=0`),
        api.get<ExercisePR[]>(`${prefix}/stats/prs`),
        api.get<BodyWeightEntry[]>(`${prefix}/bodyweight?limit=60`),
        api.get<Booking[]>(`${prefix}/bookings`),
      ])
      setProfile(p)
      setWeekStats(w)
      setSessions(s.sessions)
      setHasMore(s.has_more)
      setPrs(pr)
      setWeights(bw)
      setBookings(bk)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadAll() }, [clientId])

  useEffect(() => {
    api.get<WeekStats>(`${prefix}/stats/week?week_offset=${weekOffset}&tz_offset=${TZ_OFFSET_MIN}`)
      .then(setWeekStats)
      .catch(e => setError(e instanceof Error ? e.message : 'Ошибка'))
  }, [weekOffset, clientId])

  function refreshAfterSessionChange() {
    Promise.all([
      api.get<SessionsListResponse>(`${prefix}/sessions?limit=10&offset=0`),
      api.get<WeekStats>(`${prefix}/stats/week?week_offset=${weekOffset}&tz_offset=${TZ_OFFSET_MIN}`),
      api.get<ClientProfile>(`${prefix}/profile`),
      api.get<ExercisePR[]>(`${prefix}/stats/prs`),
    ]).then(([s, w, p, pr]) => {
      setSessions(s.sessions)
      setHasMore(s.has_more)
      setWeekStats(w)
      setProfile(p)
      setPrs(pr)
    }).catch(e => setError(e instanceof Error ? e.message : 'Ошибка'))
  }

  async function loadMore() {
    try {
      const more = await api.get<SessionsListResponse>(`${prefix}/sessions?limit=10&offset=${sessions.length}`)
      setSessions(prev => [...prev, ...more.sessions])
      setHasMore(more.has_more)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function deleteWeight(entry: BodyWeightEntry) {
    if (!(await confirmAction(`Удалить запись веса клиента ${entry.weight_kg} кг? Это нельзя отменить.`))) return
    try {
      await api.delete(`${prefix}/bodyweight/${entry.id}`)
      setWeights(prev => prev.filter(w => w.id !== entry.id))
      const fresh = await api.get<ClientProfile>(`${prefix}/profile`)
      setProfile(fresh)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  const maxDuration = weekStats ? Math.max(...weekStats.days.map(d => d.duration_min), 1) : 1

  return (
    <div>
      <div className="client-portfolio-header">
        <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '4px 12px' }} onClick={onBack}>
          <span className="ic"><BackIcon size={16} />назад</span>
        </button>
        <div style={{ flex: 1, textAlign: 'center' }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{clientName}</div>
          <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>режим тренера: полный доступ</div>
        </div>
        <div style={{ width: 80 }} />
      </div>

      {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}

      {loading && !profile && (
        <div className="card"><p className="hint">Загрузка…</p></div>
      )}

      {profile && (
        <div className="card mb-12">
          <div className="idle-info-grid">
            <div className="idle-stat">
              <span className="hint" style={{ fontSize: 11 }}>Тренировок</span>
              <strong style={{ fontSize: 20, color: 'var(--accent)' }}>{profile.sessions_count}</strong>
            </div>
            <div className="idle-stat">
              <span className="hint" style={{ fontSize: 11 }}>Текущий вес</span>
              <strong style={{ fontSize: 20, color: 'var(--accent2)' }}>
                {profile.current_weight !== null ? `${profile.current_weight} кг` : '—'}
              </strong>
            </div>
            <div className="idle-stat idle-stat--wide">
              <span className="hint" style={{ fontSize: 11 }}>Последняя тренировка</span>
              <strong>{fmtDate(profile.last_session_at)}</strong>
            </div>
            <div className="idle-stat idle-stat--wide">
              <span className="hint" style={{ fontSize: 11 }}>В системе с</span>
              <strong>{fmtDate(profile.created_at)}</strong>
              {profile.username && <span className="hint" style={{ fontSize: 11 }}>@{profile.username}</span>}
            </div>
          </div>
        </div>
      )}

      {weekStats && (
        <div className="card mb-12">
          <div className="flex-between mb-8">
            <h3 style={{ margin: 0, fontSize: 14 }}>Неделя</h3>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '2px 8px' }} aria-label="Прошлая неделя" onClick={() => setWeekOffset(o => o - 1)}><BackIcon size={16} /></button>
              <span className="hint" style={{ fontSize: 12 }}>{weekStats.week_start_iso}</span>
              <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '2px 8px' }} aria-label="Следующая неделя" onClick={() => setWeekOffset(o => Math.min(0, o + 1))} disabled={weekOffset === 0}><ForwardIcon size={16} /></button>
            </div>
          </div>
          <div className="week-chart">
            {weekStats.days.map(d => {
              const hasSession = d.sessions_count > 0
              const heightPct = hasSession
                ? (d.duration_min > 0 ? Math.max(4, Math.round(d.duration_min / maxDuration * 100)) : 4)
                : 0
              return (
                <div key={d.weekday} className="week-bar-col">
                  <div className="week-bar-track">
                    <div className={`week-bar-fill${hasSession ? ' week-bar-fill--active' : ''}`} style={{ height: `${heightPct}%` }} />
                  </div>
                  <span className="week-bar-label">{WEEKDAYS[d.weekday]}</span>
                </div>
              )
            })}
          </div>
          <div className="flex-between mt-8">
            <span className="hint" style={{ fontSize: 12 }}>За неделю</span>
            <span style={{ fontSize: 13, fontWeight: 700 }}>
              {weekStats.total_sessions_week} трен · {Math.round(weekStats.total_volume_week).toLocaleString('ru-RU')} кг
            </span>
          </div>
        </div>
      )}

      <h3 className="section-heading" style={{ fontSize: 14 }}>Тренировки</h3>
      {sessions.length === 0 && !loading && (
        <div className="card"><p className="hint">Нет тренировок</p></div>
      )}
      {sessions.slice(0, visibleCount).map(s => (
        <div key={s.id} style={{ marginBottom: 8 }}>
          <SessionCard
            session={s}
            apiPrefix={prefix}
            onDeleted={refreshAfterSessionChange}
            onUpdated={(updated) => {
              setSessions(prev => prev.map(x => x.id === updated.id ? { ...updated, exercises: updated.exercises } : x))
              api.get<WeekStats>(`${prefix}/stats/week?week_offset=${weekOffset}&tz_offset=${TZ_OFFSET_MIN}`).then(setWeekStats).catch(() => {})
            }}
          />
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        {visibleCount < sessions.length && (
          <button className="btn btn-ghost btn-sm" onClick={() => setVisibleCount(c => c + 5)}>Показать ещё</button>
        )}
        {visibleCount >= sessions.length && hasMore && (
          <button className="btn btn-ghost btn-sm" onClick={loadMore}>Загрузить ещё</button>
        )}
        {visibleCount > 3 && (
          <button className="btn btn-ghost btn-sm" onClick={() => setVisibleCount(3)}>Свернуть</button>
        )}
      </div>

      {prs.length > 0 && (
        <>
          <h3 className="section-heading" style={{ fontSize: 14 }}>Рекорды</h3>
          <p className="hint" style={{ fontSize: 12, margin: '0 0 6px' }}>Нажми на упражнение, чтобы увидеть график прогресса</p>
          <div className="card mb-12 pr-list">
            {prs.slice(0, 8).map(pr => (
              <button
                key={pr.name}
                className={`pr-row ${selectedEx === pr.name ? 'is-selected' : ''}`}
                onClick={() => setSelectedEx(pr.name)}
              >
                <span style={{ fontSize: 13 }}>{pr.name}</span>
                <strong style={{ color: 'var(--accent2)', fontSize: 13 }}>{pr.max_weight} кг</strong>
              </button>
            ))}
          </div>
          {selectedEx && <ExerciseProgressChart apiPrefix={prefix} exerciseName={selectedEx} />}
        </>
      )}

      <h3 className="section-heading" style={{ fontSize: 14 }}>Сравнение периодов</h3>
      <div className="mb-12">
        <PeriodCompare apiPrefix={prefix} />
      </div>

      <h3 className="section-heading" style={{ fontSize: 14 }}>Вес тела</h3>
      {weights.length === 0 ? (
        <div className="card mb-12"><p className="hint">Нет записей</p></div>
      ) : (
        <div className="card mb-12">
          {weights.slice().reverse().map(w => (
            <div key={w.id} className="flex-between" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
              <span style={{ fontSize: 13 }}>{utc(w.logged_at).toLocaleDateString('ru-RU', { timeZone: MSK, day: 'numeric', month: 'short' })}</span>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <strong style={{ color: 'var(--accent2)', fontSize: 13 }}>{w.weight_kg} кг</strong>
                <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '0 6px', color: 'var(--accent)' }} aria-label="Удалить замер" onClick={() => deleteWeight(w)}><CloseIcon size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      <h3 className="section-heading" style={{ fontSize: 14 }}>Брони</h3>
      {bookings.length === 0 ? (
        <div className="card mb-12"><p className="hint">Нет активных броней</p></div>
      ) : (
        <div className="card mb-12">
          {bookings.map(b => (
            <div key={b.id} className="flex-between" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
              <span style={{ fontSize: 13 }}>{fmtBooking(b.slot_time)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
