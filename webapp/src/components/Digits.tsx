import type { CSSProperties } from 'react'

/** A number as on a scoreboard: every digit sits in a cell over an unlit «8» (the cell's
 *  shadow colour is `--g`), and `cells` pads it from the left with unlit cells, so «9» in
 *  two cells reads «89» with the 8 dark. A point or a colon stands between cells as is.
 *  For numbers from 64 px up; smaller ones are plain `.n` text (shadows there are ripple). */
interface Props {
  value: string | number
  cells?: number
  label?: string  // what a screen reader says; the value by default
  className?: string
  style?: CSSProperties
}

const IN_CELL = /[0-9-]/

export default function Digits({ value, cells = 0, label, className = '', style }: Props) {
  const text = String(value)
  const lit = [...text].filter(ch => IN_CELL.test(ch)).length
  const chars = [...Array<string>(Math.max(0, cells - lit)).fill(''), ...text]
  return (
    <span className={`n digits ${className}`.trim()} style={style}>
      <span aria-hidden="true">
        {chars.map((ch, i) => (ch === '' || IN_CELL.test(ch)
          ? <span key={i} className="dg"><span className="gh">8</span><span>{ch}</span></span>
          : <span key={i}>{ch}</span>))}
      </span>
      <span className="sr-only">{label ?? text}</span>
    </span>
  )
}
