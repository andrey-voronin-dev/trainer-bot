import { useState, type CSSProperties } from 'react'
import type { Goal } from '../../api/types'
import { weekdayOf } from '../../lib/calendar'
import { plural } from '../../lib/plural'
import Digits from '../Digits'
import { MinusIcon, PlusIcon } from '../Icons'

interface Props {
  goal: Goal | null
  today: string
  onChange: (goal: number) => void
}

export const MAX_GOAL = 7

/** The top of home (TR01, CL01): the streak of weeks in big cells with «недель подряд» and the
 *  best one; «3/4 на этой неделе» and how many are left. A tap on «3/4» opens the goal ±. */
export default function StreakCard({ goal, today, onChange }: Props) {
  const [editing, setEditing] = useState(false)
  if (!goal) {
    // the same board with every cell unlit: nothing moves when the numbers come
    return (
      <section className="hs t-c6" aria-label="Серия" aria-busy="true">
        <div className="hs-top">
          <span className="hs-fit" style={{ '--cells': 2 } as CSSProperties}>
            <Digits value="" cells={2} label="" className="tb hs-streak" style={{ '--g': 'var(--g-amber)' } as CSSProperties} />
          </span>
          <span className="hs-words">
            <span className="t-h2">недель<br />подряд</span>
            <span className="hs-best"><span className="t-s">лучшая</span><span className="n n24">{'\u00a0'}</span></span>
          </span>
        </div>
        <div className="hs-week">
          <span className="hs-goal" style={{ cursor: 'default' }}>
            <span className="hs-frac" style={{ '--g': 'var(--g-white)' } as CSSProperties}>
              <Digits value="" cells={1} label="" className="tb" />
              <span className="hs-slash"><i aria-hidden="true">/</i><Digits value="" cells={1} label="" className="tb" /></span>
            </span>
            <span className="t-l">на этой неделе</span>
          </span>
          <span className="hs-left">
            <Digits value="" cells={1} label="" className="tb hs-frac" style={{ '--g': 'var(--g-amber)' } as CSSProperties} />
            <span className="t-l">осталось на неделе</span>
          </span>
        </div>
      </section>
    )
  }
  const left = Math.max(goal.goal - goal.done, 0)
  const reached = left === 0
  // the goal counts days: more left than days left in the week cannot be done any more
  const daysLeft = 7 - weekdayOf(today)
  const late = !reached && left > daysLeft
  const leftLabel = reached ? 'цель выполнена' : late ? 'на этой неделе уже не успеть' : daysLeft === 1 ? 'осталось сегодня' : 'осталось на неделе'
  const streakCells = Math.max(2, String(goal.streak).length)
  const doneTone = reached
    ? { color: 'var(--green)', '--g': 'var(--g-green)' }
    : { color: 'var(--text)', '--g': 'var(--g-white)' }
  const leftTone = reached
    ? { color: 'var(--green)', '--g': 'var(--g-green)' }
    : late ? { color: 'var(--hint)', '--g': 'var(--g-white)' }
    : { color: 'var(--accent)', '--g': 'var(--g-amber)' }

  return (
    <section className="hs t-c6" aria-label="Серия">
      <div className="hs-top">
        <span className="hs-fit" style={{ '--cells': streakCells } as CSSProperties}>
          <Digits
            value={goal.streak}
            cells={streakCells}
            className="tb hs-streak"
            style={{ color: 'var(--accent)', '--g': 'var(--g-amber)' } as CSSProperties}
          />
        </span>
        <span className="hs-words">
          <span className="t-h2">{plural(goal.streak, ['неделя', 'недели', 'недель'])}<br />подряд</span>
          <span className="hs-best"><span className="t-s">лучшая</span><span className="n n24">{goal.best}</span></span>
        </span>
      </div>
      <div className="hs-week">
        <button
          type="button"
          className="hs-goal"
          aria-expanded={editing}
          aria-label={`${goal.done} из ${goal.goal} на этой неделе — изменить цель`}
          onClick={() => setEditing(e => !e)}
        >
          <span className="hs-frac" style={doneTone as CSSProperties}>
            <Digits value={goal.done} cells={1} className="tb" />
            <span className="hs-slash"><i aria-hidden="true">/</i><Digits value={goal.goal} cells={1} className="tb" /></span>
          </span>
          <span className="t-l">на этой неделе</span>
        </button>
        <span className="hs-left">
          <Digits value={left} cells={1} className="tb hs-frac" style={leftTone as CSSProperties} />
          <span className="t-l">{leftLabel}</span>
        </span>
      </div>
      {editing && (
        <div className="hs-edit">
          <button type="button" className="hs-gb t-c4" aria-label="Меньше" disabled={goal.goal <= 1} onClick={() => onChange(goal.goal - 1)}>
            <MinusIcon size={18} />
          </button>
          <span className="n n32 hs-goalnum" aria-live="polite" aria-label={`цель: ${goal.goal}`}>{goal.goal}</span>
          <button type="button" className="hs-gb t-c4" aria-label="Больше" disabled={goal.goal >= MAX_GOAL} onClick={() => onChange(goal.goal + 1)}>
            <PlusIcon size={18} />
          </button>
          <span className="t-s hs-edit__text">тренировок в неделю · силовые и бокс</span>
        </div>
      )}
    </section>
  )
}
