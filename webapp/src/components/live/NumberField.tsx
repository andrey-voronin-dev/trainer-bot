import { useEffect, useState } from 'react'
import { formatNumber, parseNumber } from '../../lib/sets'

interface Props {
  label: string
  value: number | null
  decimal?: boolean
  caption?: string  // small line under the number: unit or a hint
  onCommit: (value: number) => void
}

/** A number that opens the keyboard on tap: decimal comma for weight, digits for reps.
 *  The value is applied on Enter or when the field loses focus; junk is ignored. */
export default function NumberField({ label, value, decimal = false, caption, onCommit }: Props) {
  const shown = value === null ? '' : formatNumber(value)
  const [text, setText] = useState(shown)
  const [focused, setFocused] = useState(false)

  useEffect(() => { if (!focused) setText(shown) }, [shown, focused])

  function commit() {
    setFocused(false)
    const parsed = parseNumber(text)
    if (parsed === null || (!decimal && !Number.isInteger(parsed))) { setText(shown); return }
    onCommit(parsed)
  }

  return (
    <div className="stepper__cell">
      <input
        className="stepper__value"
        aria-label={label}
        type="text"
        inputMode={decimal ? 'decimal' : 'numeric'}
        autoComplete="off"
        placeholder="—"
        value={text}
        onFocus={e => { setFocused(true); e.currentTarget.select() }}
        onChange={e => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
      {caption && <span className="stepper__caption">{caption}</span>}
    </div>
  )
}
