import { dayNumber, dayTitle, WEEKDAYS, weekdayOf } from '../lib/calendar'

interface Props {
  days: string[]
  today: string
  selected: string
  onPick: (day: string) => void
  /** Under each day: the letters of the people booked (the trainer's schedule). */
  letters?: Map<string, string[]>
}

/** Days in a row, six in view, the rest further to the right (TR17, CL12). */
export default function DayStrip({ days, today, selected, onPick, letters }: Props) {
  return (
    <div className="ds" role="group" aria-label="Дни">
      {days.map(day => (
        <button
          key={day}
          type="button"
          className={`ds-day t-c4${day === selected ? ' is-selected' : ''}`}
          aria-pressed={day === selected}
          aria-label={dayTitle(day, today).toLowerCase()}
          onClick={() => onPick(day)}
        >
          <span className="t-l ds-wd">{WEEKDAYS[weekdayOf(day)]}</span>
          <span className="n n32">{dayNumber(day)}</span>
          {letters && (
            <span className="ds-letters">{(letters.get(day) ?? []).map(l => <span key={l}>{l}</span>)}</span>
          )}
        </button>
      ))}
    </div>
  )
}
