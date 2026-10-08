import { useEffect, useState, type CSSProperties } from 'react'
import { api } from '../../api/client'
import type { ExercisePR, ExerciseProgress } from '../../api/types'
import { addDays, shortDate } from '../../lib/calendar'
import { formatNumber } from '../../lib/sets'
import { mskDate } from '../../lib/time'
import Digits from '../Digits'
import { BackIcon, ChevronIcon } from '../Icons'
import { LedBars } from '../Led'
import Sheet from '../live/Sheet'
import PeriodCompare from '../PeriodCompare'
import { dsegNumber } from '../live/SetRow'

interface Props {
  /** '/api' for yourself, '/api/admin/clients/{id}' for the trainer's client. */
  apiPrefix: string
  title: string
  onBack?: () => void
}

const RECORDS = 5
const BARS = 6

/** The ones done lately first. */
function latestFirst(list: ExercisePR[] | undefined): ExercisePR[] | null {
  if (!list) return null
  return [...list].sort((a, b) => (b.last_done ?? '').localeCompare(a.last_done ?? '') || b.max_weight - a.max_weight)
}

function progressPath(apiPrefix: string, exercise: string) {
  return `${apiPrefix}/stats/exercise/${encodeURIComponent(exercise)}`
}

/** «Статистика» (TR14, CL10): an exercise's best weight in cells and how it moved in a month,
 *  its last workouts as lit bars; records with the best set; «Сравнить два периода». */
export default function StatsView({ apiPrefix, title, onBack }: Props) {
  const [records, setRecords] = useState<ExercisePR[] | null>(() => latestFirst(api.peek<ExercisePR[]>(`${apiPrefix}/stats/prs`)))
  const [selected, setSelected] = useState<string | null>(() => records?.[0]?.name ?? null)
  const [progress, setProgress] = useState<ExerciseProgress | null>(() => (selected ? api.peek<ExerciseProgress>(progressPath(apiPrefix, selected)) ?? null : null))
  const [all, setAll] = useState(false)
  const [comparing, setComparing] = useState(false)

  useEffect(() => {
    api.get<ExercisePR[]>(`${apiPrefix}/stats/prs`)
      .then(list => {
        const sorted = latestFirst(list)!
        setRecords(sorted)
        setSelected(s => s ?? sorted[0]?.name ?? null)
      })
      .catch(() => setRecords([]))
  }, [apiPrefix])

  useEffect(() => {
    if (!selected) return
    let alive = true
    setProgress(api.peek<ExerciseProgress>(progressPath(apiPrefix, selected)) ?? null)
    api.get<ExerciseProgress>(progressPath(apiPrefix, selected))
      .then(p => { if (alive) setProgress(p) })
      .catch(() => {})
    return () => { alive = false }
  }, [apiPrefix, selected])

  const record = records?.find(r => r.name === selected)
  // done with the body's own weight (0 kg): the record and the bars are reps, not kilos
  const ownWeight = !!record && record.max_weight === 0
  const valueOf = (p: { max_weight: number; max_reps?: number }) => (ownWeight ? p.max_reps ?? 0 : p.max_weight)
  const points = progress?.data ?? []
  const shown = points.slice(-BARS)
  // «+10 за месяц»: the record now against the best a month ago, when there is one
  const monthAgo = addDays(mskDate(), -30)
  const before = points.filter(p => mskDate(p.date) <= monthAgo).map(valueOf)
  const best = record ? (ownWeight ? record.reps ?? 0 : record.max_weight) : 0
  const delta = record && before.length ? Math.round((best - Math.max(...before)) * 100) / 100 : null
  const weight = record ? dsegNumber(best) : ''
  const unit = ownWeight ? 'повторов' : 'кг'
  const list = records ?? []
  const visible = all ? list : list.slice(0, RECORDS)

  return (
    <div className="sv">
      <header className="t-head">
        {onBack && (
          <button type="button" className="t-ib" aria-label="Назад" onClick={onBack}><BackIcon size={20} /></button>
        )}
        <h1 className="t-h1" style={{ flex: 1 }}>{title}</h1>
      </header>

      {records !== null && list.length === 0 && (
        <p className="t-s">Статистика появится после первой силовой тренировки</p>
      )}

      {records === null && (
        <section className="sv-top t-c6" aria-label="Лучший вес" aria-busy="true">
          <span className="t-l">лучший вес</span>
          <div className="sv-best">
            <Digits value="" cells={3} label="" className="tb n104" style={{ '--g': 'var(--g-amber)', '--cells': 3 } as CSSProperties} />
            <span className="sv-best__side"><span className="t-s">кг</span></span>
          </div>
        </section>
      )}

      {record && (
        <section className="sv-top t-c6" aria-label="Лучший вес">
          <span className="t-l">{record.name} · {ownWeight ? 'свой вес, больше всего повторов' : 'лучший вес'}</span>
          <div className="sv-best">
            <Digits
              value={weight}
              cells={weight.replace('.', '').length}
              className="tb n104"
              label={`${formatNumber(best)} ${unit}`}
              style={{ color: 'var(--accent)', '--g': 'var(--g-amber)', '--cells': weight.replace('.', '').length } as CSSProperties}
            />
            <span className="sv-best__side">
              <span className="t-s">{unit}</span>
              {delta !== null && (
                <span className="t-bs t-tn" style={{ color: delta > 0 ? 'var(--green)' : 'var(--hint)' }}>
                  {delta > 0 ? '+' : delta < 0 ? '−' : ''}{formatNumber(Math.abs(delta))} за месяц
                </span>
              )}
            </span>
          </div>
          {shown.length > 0 && (
            <LedBars
              values={shown.map(valueOf)}
              labels={shown.map(p => shortDate(mskDate(p.date)))}
              label={`${record.name}: ${ownWeight ? 'больше всего повторов' : 'лучший вес'} на последних тренировках — ${shown.map(p => formatNumber(valueOf(p))).join(', ')} ${unit}`}
            />
          )}
        </section>
      )}

      {list.length > 0 && (
        <section className="sv-recs" aria-label="Рекорды">
          <div className="sv-rec sv-rec--head"><span className="t-l">Рекорды</span><span className="t-l">лучший подход</span></div>
          {visible.map(r => (
            <button
              key={r.name}
              type="button"
              className="sv-rec"
              aria-pressed={r.name === selected}
              onClick={() => setSelected(r.name)}
            >
              <span className="sv-rec__name">{r.name}</span>
              {r.max_weight === 0 ? (
                <span className="sv-rec__own" aria-label={`свой вес, ${r.reps} повторов`}>
                  <span className="t-s">свой вес</span><span className="n n24">× {r.reps}</span>
                </span>
              ) : (
                <span className="n n24" aria-label={`${formatNumber(r.max_weight)} на ${r.reps}`}>{dsegNumber(r.max_weight)} × {r.reps}</span>
              )}
            </button>
          ))}
          {list.length > RECORDS && (
            <button type="button" className="t-toggle" aria-expanded={all} onClick={() => setAll(a => !a)}>
              <ChevronIcon open={all} size={16} />{all ? 'Свернуть' : 'Показать все'}
            </button>
          )}
        </section>
      )}

      {list.length > 0 && (
        <button type="button" className="t-second sv-compare" onClick={() => setComparing(true)}>Сравнить два периода</button>
      )}

      {comparing && (
        <Sheet title="Сравнить два периода" onClose={() => setComparing(false)} tall>
          <div className="t-sheet__body"><PeriodCompare apiPrefix={apiPrefix} /></div>
        </Sheet>
      )}
    </div>
  )
}
