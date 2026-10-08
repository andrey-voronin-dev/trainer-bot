import { useEffect, useState } from 'react'
import { api, errorText } from '../api/client'
import type { PeriodCompareResponse } from '../api/types'
import { addDays, shortDate } from '../lib/calendar'
import { formatNumber } from '../lib/sets'
import { mskDate } from '../lib/time'

interface Props {
  // '/api' for the current user, '/api/admin/clients/{id}' for a trainer's client
  apiPrefix: string
}

const LENGTHS = [
  { days: 7, label: 'неделя' },
  { days: 14, label: '2 недели' },
  { days: 30, label: 'месяц' },
]

/** The last `days` days up to today in Moscow and as many before them. */
function periods(days: number) {
  const end1 = mskDate()
  const start1 = addDays(end1, -(days - 1))
  const end2 = addDays(start1, -1)
  return { p1: { start: start1, end: end1 }, p2: { start: addDays(end2, -(days - 1)), end: end2 } }
}

/** «+3», «−2,5», «=»: more is green, less is just grey — fewer kilos is not a mistake. */
function Diff({ now, before, neutral }: { now: number | null; before: number | null; neutral?: boolean }) {
  if (now === null || before === null) return <span className="t-s pc-d">—</span>
  const diff = Math.round((now - before) * 10) / 10
  if (diff === 0) return <span className="t-s pc-d">=</span>
  const color = neutral || diff < 0 ? 'var(--hint)' : 'var(--green)'
  return <span className="t-bs t-tn pc-d" style={{ color }}>{diff > 0 ? '+' : '−'}{formatNumber(Math.abs(diff))}</span>
}

function Row({ name, now, before, unit = '', neutral }: { name: string; now: number | null; before: number | null; unit?: string; neutral?: boolean }) {
  // «11 324»: whole numbers grouped, fractions with a comma
  const text = (v: number | null) => (v === null ? '—' : `${Number.isInteger(v) ? v.toLocaleString('ru-RU') : formatNumber(v)}${unit}`)
  return (
    <div className="pc-row">
      <span className="t-b pc-name">{name}</span>
      <span className="t-bs t-tn pc-v">{text(now)}</span>
      <span className="t-b t-tn pc-v" style={{ color: 'var(--hint)' }}>{text(before)}</span>
      <Diff now={now} before={before} neutral={neutral} />
    </div>
  )
}

/** «Сравнить два периода»: a week, two or a month against as many days before them — workouts,
 *  the volume, the body weight and the best weight of each exercise. Shown as soon as a length
 *  is picked. */
export default function PeriodCompare({ apiPrefix }: Props) {
  const [days, setDays] = useState(7)
  const [result, setResult] = useState<PeriodCompareResponse | null>(null)
  const [error, setError] = useState('')
  const { p1, p2 } = periods(days)

  useEffect(() => {
    let alive = true
    setError('')
    api.get<PeriodCompareResponse>(
      `${apiPrefix}/stats/compare?p1_start=${p1.start}&p1_end=${p1.end}&p2_start=${p2.start}&p2_end=${p2.end}`,
    )
      .then(data => { if (alive) setResult(data) })
      .catch(e => { if (alive) setError(errorText(e)) })
    return () => { alive = false }
  }, [apiPrefix, days])

  const one = result?.period1
  const two = result?.period2
  return (
    <div className="pc">
      <div className="hc-views t-c4 pc-len" role="radiogroup" aria-label="Длина периода">
        {LENGTHS.map(l => (
          <button key={l.days} type="button" role="radio" aria-checked={days === l.days} onClick={() => setDays(l.days)}>
            {l.label}
          </button>
        ))}
      </div>

      <div className="pc-row pc-row--head">
        <span />
        <span className="t-l pc-v">сейчас<span className="pc-dates t-tn">{shortDate(p1.start)}–{shortDate(p1.end)}</span></span>
        <span className="t-l pc-v">до этого<span className="pc-dates t-tn">{shortDate(p2.start)}–{shortDate(p2.end)}</span></span>
        <span className="t-l pc-d">разница</span>
      </div>

      {error && <p className="t-err" role="alert">{error}</p>}
      {!result && !error && <p className="t-s">Считаю…</p>}
      {one && two && (
        <>
          <Row name="Тренировок" now={one.sessions_count} before={two.sessions_count} />
          <Row name="Объём, кг" now={Math.round(one.total_volume)} before={Math.round(two.total_volume)} />
          {(one.avg_bodyweight !== null || two.avg_bodyweight !== null) && (
            <Row name="Средний вес тела, кг" now={one.avg_bodyweight} before={two.avg_bodyweight} neutral />
          )}
          {one.top_exercises.some(ex => ex.max_weight > 0) && <span className="t-l pc-sub">лучший вес, кг</span>}
          {/* done with the body's own weight: 0 against 0 says nothing — its reps are on the board above */}
          {one.top_exercises.filter(ex => ex.max_weight > 0).map(ex => (
            <Row
              key={ex.name}
              name={ex.name}
              now={ex.max_weight}
              before={two.top_exercises.find(e => e.name === ex.name)?.max_weight ?? null}
            />
          ))}
        </>
      )}
    </div>
  )
}
