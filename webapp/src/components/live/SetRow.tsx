import { useRef, type CSSProperties } from 'react'
import type { Row } from '../../lib/liveRows'
import { EFFORT_LABELS } from '../../lib/sets'
import { CheckIcon } from '../Icons'

interface Props {
  row: Row
  number: number  // as people count: a right and a left are one set
  current: boolean  // the set on the scoreboard
  color: string  // the colour of the person
  onTap: () => void
  onLongPress: () => void
}

const LONG_PRESS_MS = 500

/** A digit-friendly weight: the point, not the comma (DSEG has no comma). */
export const dsegNumber = (value: number) => String(Math.round(value * 100) / 100)

/** One set in the plan (TR11): number, «16 × 10» in digits, a tick once recorded; the current
 *  one on the «now» fill in the person's colour. A tap edits the set on the scoreboard, a long
 *  press opens «разминка / удалить»; a set that did not reach the server says so and retries. */
export default function SetRow({ row, number, current, color, onTap, onLongPress }: Props) {
  const timer = useRef<number | null>(null)
  const longPressed = useRef(false)

  function startPress() {
    longPressed.current = false
    timer.current = window.setTimeout(() => {
      longPressed.current = true
      onLongPress()
    }, LONG_PRESS_MS)
  }
  function cancelPress() {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  function tap() {
    if (longPressed.current) { longPressed.current = false; return }
    onTap()
  }

  const weight = row.weight === null ? '—' : dsegNumber(row.weight)
  const side = row.side === 'R' ? 'п' : row.side === 'L' ? 'л' : null
  const cls = ['sr', `sr--${row.status}`]
  if (current) cls.push('sr--current')

  return (
    <li className={cls.join(' ')} aria-current={current ? 'step' : undefined} style={{ '--pc': color } as CSSProperties}>
      <button
        type="button"
        className="sr__body"
        onClick={tap}
        onPointerDown={startPress}
        onPointerUp={cancelPress}
        onPointerLeave={cancelPress}
        onPointerCancel={cancelPress}
        onContextMenu={e => {
          // a long press on Android and a right click: the same menu, once
          e.preventDefault()
          cancelPress()
          if (!longPressed.current) { longPressed.current = true; onLongPress() }
        }}
        aria-label={`Подход ${number}${side ? ` ${side === 'п' ? 'правая' : 'левая'}` : ''}: ${row.weight === null ? 'вес не введён' : weight} на ${row.reps}`}
      >
        <span className="t-s sr__no">{number}{side && <em>{side}</em>}</span>
        <span className="n n24 sr__value">{weight}<span className="sr__x">×</span>{row.reps}</span>
        {row.warmup && <span className="sr__tag">разминка</span>}
        {row.effort && <span className="sr__tag">{EFFORT_LABELS[row.effort]}</span>}
        {row.note && <span className="sr__tag" title={row.note}>заметка</span>}
        {row.status === 'failed' && <span className="sr__failed">не сохранено · повторить</span>}
        {row.status === 'saved' && <span className="sr__done" role="img" aria-label="записан"><CheckIcon size={20} /></span>}
        {row.status === 'saving' && <span className="sr__done sr__done--pending" role="img" aria-label="сохраняется"><CheckIcon size={20} /></span>}
      </button>
    </li>
  )
}
