import type { CSSProperties, ReactNode } from 'react'
import { CloseIcon } from '../Icons'

interface Props {
  title: string
  /** A line under the title: what the sheet is about («румынская тяга · подход 3»). */
  subtitle?: ReactNode
  /** Next to the title, e.g. whose plan it is. */
  aside?: ReactNode
  onClose: () => void
  children: ReactNode
  /** Full height with a scrolling body (lists); otherwise as high as the content. */
  tall?: boolean
  /** Without the ✕ in the corner: the sheet has its own way out. */
  noClose?: boolean
  className?: string
  style?: CSSProperties
}

/** A sheet from the bottom over the screen, which still shows through the scrim; a tap on the
 *  scrim closes it. Top corners cut, a grabber, the title and ✕. */
export default function Sheet({ title, subtitle, aside, onClose, children, tall, noClose, className = '', style }: Props) {
  return (
    <div className="t-sheet-wrap">
      <button type="button" className="t-scrim" aria-hidden="true" tabIndex={-1} onClick={onClose} />
      <section
        role="dialog"
        aria-label={title}
        className={`t-sheet${tall ? ' t-sheet--tall' : ''} ${className}`.trim()}
        style={style}
      >
        <span className="t-grab" aria-hidden="true" />
        <div className="t-head">
          <div style={{ minWidth: 0 }}>
            <div className="t-h1">{title}</div>
            {subtitle && <div className="t-s t-tn">{subtitle}</div>}
          </div>
          <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {aside}
            {!noClose && <button type="button" className="t-ib" aria-label="Закрыть" onClick={onClose}><CloseIcon /></button>}
          </span>
        </div>
        {children}
      </section>
    </div>
  )
}
