import { useEffect, useState, type CSSProperties } from 'react'
import { api, errorText } from '../../api/client'
import type { BodyWeightEntry } from '../../api/types'
import { shortDate, weekdayOf, WEEKDAYS } from '../../lib/calendar'
import { formatNumber, parseNumber } from '../../lib/sets'
import { confirmAction, tg } from '../../lib/telegram'
import { mskDate } from '../../lib/time'
import { changeColor, mean7, signed, weightByDay, weightSummary } from '../../lib/weight'
import Digits from '../Digits'
import { BackIcon } from '../Icons'
import { LedDots } from '../Led'
import Sheet from '../live/Sheet'

interface Props {
  /** '/api' for yourself, '/api/admin/clients/{id}' for the trainer's client. */
  apiPrefix: string
  title: string
  /** Only for yourself: the trainer looks at a client's weight and can delete a wrong entry. */
  canAdd: boolean
  onBack?: () => void
  /** After a new entry or a deleted one. */
  onChanged?: () => void
}

const COLUMNS = 15

/** «Вес» (TR15, CL11): the last entry big, the mean of seven days and how it moved in a week,
 *  measures as grey columns with the mean in amber, «Записать вес» and the history by days. */
export default function WeightView({ apiPrefix, title, canAdd, onBack, onChanged }: Props) {
  const path = `${apiPrefix}/bodyweight?limit=60`
  const [entries, setEntries] = useState<BodyWeightEntry[] | null>(() => api.peek<BodyWeightEntry[]>(path) ?? null)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<BodyWeightEntry | null>(null)
  const today = mskDate()

  function load() {
    api.get<BodyWeightEntry[]>(path).then(setEntries).catch(() => setEntries(prev => prev ?? []))
  }
  useEffect(load, [path])
  // an added or deleted entry is kept for the next opening too
  useEffect(() => {
    if (entries) api.remember(path, entries)
  }, [path, entries])

  async function add() {
    const kg = parseNumber(text)
    if (kg === null || kg < 20 || kg > 300) { setError('Вес — число от 20 до 300'); return }
    setBusy(true)
    setError('')
    try {
      const entry = await api.post<BodyWeightEntry>('/api/bodyweight', { weight_kg: kg })
      tg?.HapticFeedback?.notificationOccurred('success')
      setEntries(prev => [...(prev ?? []), entry])
      setAdding(false)
      setText('')
      onChanged?.()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove(entry: BodyWeightEntry) {
    if (!(await confirmAction(`Удалить запись веса ${formatNumber(entry.weight_kg)} кг? Это нельзя отменить.`))) return
    const url = apiPrefix === '/api' ? `/api/bodyweight/${entry.id}` : `${apiPrefix}/bodyweight/${entry.id}`
    setError('')
    try {
      await api.delete(url)
    } catch (e) {
      setError(errorText(e))
      return
    }
    setEntries(prev => (prev ?? []).filter(e => e.id !== entry.id))
    setPicked(null)
    onChanged?.()
  }

  const summary = entries ? weightSummary(entries, today) : null
  const days = entries ? weightByDay(entries) : new Map<string, number>()
  const columns = [...days.entries()].slice(-COLUMNS)
  const history = [...(entries ?? [])].sort((a, b) => b.logged_at.localeCompare(a.logged_at) || b.id - a.id)
  const change = summary?.weekChange ?? null

  return (
    <div className="wv">
      <header className="t-head">
        {onBack && <button type="button" className="t-ib" aria-label="Назад" onClick={onBack}><BackIcon size={20} /></button>}
        <h1 className="t-h1" style={{ flex: 1 }}>{title}</h1>
      </header>

      {summary ? (
        <section className="wv-top t-c6" aria-label="Вес">
          <div className="wv-now">
            <Digits
              value={summary.kg.toFixed(1)}
              cells={3}
              className="tb n104"
              label={`${formatNumber(summary.kg)} кг`}
              style={{ color: 'var(--accent)', '--g': 'var(--g-amber)' } as CSSProperties}
            />
            <span className="t-s">кг · {shortDate(summary.day)}</span>
          </div>
          <div className="wv-pair">
            <span className="wv-cell">
              {summary.avg7 !== null
                ? <Digits value={summary.avg7.toFixed(1)} cells={3} className="tb n64" label={formatNumber(summary.avg7)} />
                : <span className="n n64 wv-none">—</span>}
              <span className="t-l">среднее за 7 дней</span>
            </span>
            <span className="wv-cell">
              {change !== null ? (
                <span className="wv-change" style={{ color: changeColor(change), '--g': Math.abs(change) >= 0.2 ? 'var(--g-green)' : 'var(--g-white)' } as CSSProperties}>
                  {signed(change).sign === '+' && <i aria-hidden="true">+</i>}
                  <Digits
                    value={(signed(change).sign === '-' ? '-' : '') + signed(change).digits}
                    className="tb n64"
                    label={`${change > 0 ? '+' : change < 0 ? '−' : ''}${formatNumber(Math.abs(change))}`}
                  />
                </span>
              ) : <span className="n n64 wv-none">—</span>}
              <span className="t-l">за неделю</span>
            </span>
          </div>
          {columns.length > 1 && (
            <LedDots
              values={columns.map(([, kg]) => kg)}
              averages={columns.map(([d]) => mean7(days, d))}
              first={shortDate(columns[0][0])}
              last={shortDate(columns[columns.length - 1][0])}
              label={`Вес за последние замеры: от ${formatNumber(Math.min(...columns.map(([, kg]) => kg)))} до ${formatNumber(Math.max(...columns.map(([, kg]) => kg)))} кг`}
            />
          )}
        </section>
      ) : entries === null ? (
        <section className="wv-top t-c6" aria-label="Вес" aria-busy="true">
          <div className="wv-now">
            <Digits value="" cells={3} label="" className="tb n104" style={{ '--g': 'var(--g-amber)' } as CSSProperties} />
            <span className="t-s">кг</span>
          </div>
          <div className="wv-pair">
            <span className="wv-cell"><Digits value="" cells={3} label="" className="tb n64" /><span className="t-l">среднее за 7 дней</span></span>
            <span className="wv-cell"><Digits value="" cells={3} label="" className="tb n64" /><span className="t-l">за неделю</span></span>
          </div>
        </section>
      ) : (
        <p className="t-s">Замеров пока нет</p>
      )}

      {canAdd && <button type="button" className="t-main" onClick={() => { setAdding(true); setError('') }}>Записать вес</button>}

      {history.length > 0 && (
        <section className="wv-hist" aria-label="История">
          <span className="t-l">История</span>
          {history.map(e => {
            const day = mskDate(e.logged_at)
            const wd = WEEKDAYS[weekdayOf(day)]
            return (
              <button key={e.id} type="button" className="wv-row" onClick={() => { setPicked(e); setError('') }}>
                <span>{wd[0].toUpperCase() + wd.slice(1)}, {shortDate(day)}</span>
                <span className="n n24">{e.weight_kg.toFixed(1)}</span>
              </button>
            )
          })}
        </section>
      )}

      {adding && (
        <Sheet title="Записать вес" onClose={() => setAdding(false)}>
          <input
            className="t-field wv-input"
            inputMode="decimal"
            aria-label="Вес, кг"
            placeholder="78,2"
            value={text}
            autoFocus
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') add() }}
          />
          {error && <p className="t-err" role="alert">{error}</p>}
          <button type="button" className="t-main" disabled={busy || parseNumber(text) === null} onClick={add}>
            {busy ? 'Сохраняю…' : 'Сохранить'}
          </button>
        </Sheet>
      )}

      {picked && (
        <Sheet
          title={`${formatNumber(picked.weight_kg)} кг`}
          subtitle={shortDate(mskDate(picked.logged_at))}
          onClose={() => { setPicked(null); setError('') }}
        >
          {error && <p className="t-err" role="alert">{error}</p>}
          <button type="button" className="t-second" style={{ color: 'var(--danger)' }} onClick={() => remove(picked)}>
            Удалить замер
          </button>
        </Sheet>
      )}
    </div>
  )
}
