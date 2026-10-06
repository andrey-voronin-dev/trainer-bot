import { useRef } from 'react'
import type { Row } from '../../lib/liveRows'
import { formatNumber } from '../../lib/sets'
import { CheckIcon } from '../Icons'

interface Props {
  row: Row
  number: number
  active: boolean
  selected: boolean
  onCheck: () => void
  onTap: () => void
  onLongPress: () => void
}

const LONG_PRESS_MS = 500

/** One set: planned (grey), the active one with the big tick, recorded (green), or
 *  «не сохранено · повторить» after a network error. Long press opens the row menu. */
export default function SetRow({ row, number, active, selected, onCheck, onTap, onLongPress }: Props) {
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

  const weight = row.weight === null ? '—' : formatNumber(row.weight) + (row.perSide ? '/ст' : '')
  const side = row.side === 'R' ? 'П' : row.side === 'L' ? 'Л' : null
  const cls = ['set-row', `set-row--${row.status}`]
  if (active) cls.push('set-row--active')
  if (selected) cls.push('set-row--selected')

  return (
    <li className={cls.join(' ')} aria-current={active ? 'step' : undefined}>
      <button
        type="button"
        className="set-row__body"
        onClick={tap}
        onPointerDown={startPress}
        onPointerUp={cancelPress}
        onPointerLeave={cancelPress}
        onPointerCancel={cancelPress}
        onContextMenu={e => { e.preventDefault(); cancelPress(); longPressed.current = false; onLongPress() }}
      >
        <span className="set-row__no">{number}{side && <em>{side}</em>}</span>
        <span className="set-row__value">{weight} × {row.reps}</span>
        {row.warmup && <span className="set-row__tag">разминка</span>}
        {row.status === 'failed' && <span className="set-row__failed">не сохранено · повторить</span>}
        {row.status === 'saved' && <span className="set-row__done" role="img" aria-label="записан"><CheckIcon size={22} /></span>}
        {row.status === 'saving' && <span className="set-row__done set-row__done--pending" role="img" aria-label="сохраняется"><CheckIcon size={22} /></span>}
      </button>
      {active && (
        <button
          type="button"
          className="set-row__check"
          aria-label={`Записать подход ${number}`}
          disabled={row.weight === null}
          onClick={onCheck}
        ><CheckIcon size={32} /></button>
      )}
    </li>
  )
}
