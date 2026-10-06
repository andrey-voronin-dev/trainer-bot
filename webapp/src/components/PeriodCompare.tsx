import { useState } from 'react'
import { api } from '../api/client'
import type { PeriodCompareResponse } from '../api/types'

interface Props {
  // '/api' for the current user, '/api/admin/clients/{id}' for a trainer's client
  apiPrefix: string
}

type Period = { start: string; end: string }

function localDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function computePeriods(days: number): { p1: Period; p2: Period } {
  const now = new Date()
  const e1 = new Date(now)
  const s1 = new Date(now); s1.setDate(now.getDate() - (days - 1))
  const e2 = new Date(s1); e2.setDate(s1.getDate() - 1)
  const s2 = new Date(e2); s2.setDate(e2.getDate() - (days - 1))
  return {
    p1: { start: localDateStr(s1), end: localDateStr(e1) },
    p2: { start: localDateStr(s2), end: localDateStr(e2) },
  }
}

function daysLabel(n: number): string {
  if (n === 1) return '1 день'
  if (n >= 2 && n <= 4) return `${n} дня`
  return `${n} дней`
}

function fmtShort(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })
}

function deltaColor(diff: number): string {
  if (diff > 0) return 'var(--green)'
  if (diff < 0) return 'var(--accent)'
  return 'var(--hint)'
}

const tdL = { padding: '7px 8px', color: 'var(--hint)', fontSize: 12 } as const
const tdV = { padding: '7px 8px', textAlign: 'center' as const, fontWeight: 600 }
const tdD = { padding: '7px 8px', textAlign: 'center' as const, fontSize: 12 }
const sep = {}  // rows differ by nothing but air: no lines

function DeltaCell({ v1, v2 }: { v1: number | null; v2: number | null }) {
  if (v1 === null || v2 === null) return <td style={tdD}>—</td>
  const diff = +(v1 - v2).toFixed(1)
  if (diff === 0) return <td style={{ ...tdD, color: 'var(--hint)' }}>=</td>
  return <td style={{ ...tdD, color: deltaColor(diff) }}>{diff > 0 ? '+' : ''}{diff}</td>
}

export default function PeriodCompare({ apiPrefix }: Props) {
  const [days, setDays] = useState(7)
  const [result, setResult] = useState<PeriodCompareResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const { p1, p2 } = computePeriods(days)

  async function load() {
    setLoading(true)
    setError('')
    try {
      const data = await api.get<PeriodCompareResponse>(
        `${apiPrefix}/stats/compare?p1_start=${p1.start}&p1_end=${p1.end}&p2_start=${p2.start}&p2_end=${p2.end}`
      )
      setResult(data)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <div className="card" style={{ padding: '14px 16px', marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span className="hint" style={{ fontSize: 12 }}>Период сравнения</span>
          <strong style={{ color: 'var(--accent)', fontSize: 15 }}>{daysLabel(days)}</strong>
        </div>
        <input
          type="range" min={1} max={30} value={days}
          aria-label="Длина периода, дней"
          onChange={e => { setDays(+e.target.value); setResult(null) }}
          style={{ width: '100%', accentColor: 'var(--accent)' }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12 }}>
          <div>
            <span className="hint">Сейчас: </span>
            <span>{fmtShort(p1.start)} — {fmtShort(p1.end)}</span>
          </div>
          <div style={{ textAlign: 'right' }}>
            <span className="hint">До этого: </span>
            <span>{fmtShort(p2.start)} — {fmtShort(p2.end)}</span>
          </div>
        </div>
      </div>
      <button type="button" className="t-main" onClick={load} disabled={loading}>
        {loading ? 'Считаю…' : 'Сравнить'}
      </button>
      {error && <p className="t-err">{error}</p>}

      {result && (
        <div className="card" style={{ marginTop: 12, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th style={{ ...tdL, fontWeight: 400 }} />
                <th style={{ ...tdV, color: 'var(--accent)' }}>Сейчас</th>
                <th style={{ ...tdV, color: 'var(--hint)', fontWeight: 400 }}>До этого</th>
                <th style={{ ...tdD, color: 'var(--hint)', fontWeight: 400 }}>разница</th>
              </tr>
            </thead>
            <tbody>
              <tr style={sep}>
                <td style={tdL}>Тренировок</td>
                <td style={tdV}>{result.period1.sessions_count}</td>
                <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{result.period2.sessions_count}</td>
                <DeltaCell v1={result.period1.sessions_count} v2={result.period2.sessions_count} />
              </tr>
              <tr style={sep}>
                <td style={tdL}>Объём, кг</td>
                <td style={tdV}>{Math.round(result.period1.total_volume).toLocaleString('ru-RU')}</td>
                <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{Math.round(result.period2.total_volume).toLocaleString('ru-RU')}</td>
                <DeltaCell v1={result.period1.total_volume} v2={result.period2.total_volume} />
              </tr>
              {(result.period1.avg_bodyweight !== null || result.period2.avg_bodyweight !== null) && (
                <tr style={sep}>
                  <td style={tdL}>Средний вес тела</td>
                  <td style={tdV}>{result.period1.avg_bodyweight !== null ? `${result.period1.avg_bodyweight} кг` : '—'}</td>
                  <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{result.period2.avg_bodyweight !== null ? `${result.period2.avg_bodyweight} кг` : '—'}</td>
                  <td style={tdD}>—</td>
                </tr>
              )}
              {result.period1.top_exercises.map(ex => {
                const ex2 = result.period2.top_exercises.find(e => e.name === ex.name)
                return (
                  <tr key={ex.name} style={sep}>
                    <td style={tdL}>{ex.name}</td>
                    <td style={tdV}>{ex.max_weight} кг</td>
                    <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{ex2 ? `${ex2.max_weight} кг` : '—'}</td>
                    <DeltaCell v1={ex.max_weight} v2={ex2?.max_weight ?? null} />
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
