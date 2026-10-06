import { useRef, type CSSProperties } from 'react'
import type { LiveSession } from '../../api/types'
import { activeRow, lastTop, setNumber, type ExercisePlan, type Row } from '../../lib/liveRows'
import { toneOf } from '../../lib/people'
import { formatNumber } from '../../lib/sets'
import { GripIcon, PlusIcon, TrashIcon } from '../Icons'
import SetRow, { dsegNumber } from './SetRow'
import Sheet from './Sheet'
import { useDragReorder } from './useDragReorder'

interface Props {
  sessions: LiveSession[]
  personIdx: number
  meId: number
  labelOf: (s: LiveSession) => string
  planOf: (exercise: string) => ExercisePlan | undefined
  expanded: string[]
  current: string | null
  currentRowKey: string | null  // the set on the scoreboard
  onPerson: (i: number) => void
  onToggle: (exercise: string) => void
  onTapRow: (exercise: string, row: Row) => void
  onLongPressRow: (exercise: string, row: Row) => void
  onRemove: (exercise: string) => void
  onAddRow: (exercise: string) => void
  onAddExercises: () => void
  onMove: (names: string[]) => void
  onClose: () => void
}

/** «План» (TR11, CL07): the whole workout of one person over the scoreboard. Exercises in a
 *  list with «N/M» and a handle; the unfolded one shows its sets — a tap edits a set on the
 *  scoreboard, a long press opens «разминка / удалить» — a bin and «+ подход». Two people:
 *  a switch at the top. */
export default function PlanSheet({
  sessions, personIdx, meId, labelOf, planOf, expanded, current, currentRowKey,
  onPerson, onToggle, onTapRow, onLongPressRow, onRemove, onAddRow, onAddExercises, onMove, onClose,
}: Props) {
  const session = sessions[personIdx]
  const tone = toneOf(session.user.id === meId)
  const list = useRef<HTMLDivElement>(null)
  const reorder = useDragReorder({
    keys: session.exercises.map(e => e.exercise),
    onMove,
    visibleArea: () => {
      const box = list.current?.getBoundingClientRect()
      return { top: box?.top ?? 0, bottom: box?.bottom ?? window.innerHeight }
    },
  })

  const people = sessions.length > 1 && (
    <span className="pl-people" role="group" aria-label="Чей план">
      {sessions.map((s, i) => {
        const t = toneOf(s.user.id === meId)
        const on = i === personIdx
        return (
          <button
            key={s.session_id}
            type="button"
            className="pl-person t-c4"
            aria-pressed={on}
            style={on ? { background: t.color, color: t.onColor } : { color: t.color }}
            onClick={() => onPerson(i)}
          >{labelOf(s)}</button>
        )
      })}
    </span>
  )

  return (
    <Sheet title="План" onClose={onClose} tall aside={people} noClose={sessions.length > 1}>
      <div className="t-sheet__body" ref={list}>
        {session.exercises.length === 0 && <p className="t-s">Упражнений пока нет</p>}
        <ul className={`pl-list${reorder.dragging ? ' t-drag-list--dragging' : ''}`} aria-label={`План: ${labelOf(session)}`}>
          {session.exercises.map(ex => {
            const name = ex.exercise
            const plan = planOf(name)
            if (!plan) return null
            const open = expanded.includes(name)
            const recorded = plan.rows.filter(r => r.status === 'saved' || r.status === 'saving')
            const total = plan.rows.filter(r => r.side !== 'L').length
            const doneCount = recorded.filter(r => r.side !== 'L').length
            const complete = total > 0 && recorded.length === plan.rows.length
            const top = lastTop(ex)
            const summary = recorded.length > 0
              ? `${dsegNumber(recorded[recorded.length - 1].weight ?? 0)} × ${recorded[recorded.length - 1].reps}`
              : top ? `прошлый раз ${formatNumber(top.weight)} × ${top.reps}` : 'впервые'
            const isCurrent = name === current
            const cls = ['pl-ex', 't-c6']
            if (open) cls.push('pl-ex--open')
            if (isCurrent) cls.push('pl-ex--current')
            if (reorder.dragging === name) cls.push('is-dragging')
            return (
              <li key={name} className={cls.join(' ')} style={{ '--pc': tone.color } as CSSProperties} {...reorder.itemProps(name)}>
                <div className="pl-ex__head">
                  <button type="button" className="pl-ex__toggle" aria-expanded={open} onClick={() => onToggle(name)}>
                    <span className="pl-ex__text">
                      <span className="t-bs pl-ex__name">{name}</span>
                      {!open && <span className="t-s t-tn">{summary}</span>}
                    </span>
                    {!open && (
                      <span className={`n n32 pl-ex__count${complete ? ' is-done' : ''}`} aria-label={`записано ${doneCount} из ${total}`}>
                        {doneCount}/{total}
                      </span>
                    )}
                  </button>
                  {open && (
                    <button type="button" className="t-grip" aria-label="Убрать упражнение" onClick={() => onRemove(name)}>
                      <TrashIcon />
                    </button>
                  )}
                  <button className="t-grip pl-ex__grip" aria-label="Переместить упражнение" {...reorder.handleProps(name)}>
                    <GripIcon />
                  </button>
                </div>
                {open && (
                  <div className="pl-ex__body">
                    <ol className="pl-sets" aria-label={`Подходы: ${name}`}>
                      {plan.rows.map(row => (
                        <SetRow
                          key={row.key}
                          row={row}
                          number={setNumber(plan, row)}
                          current={row.key === (currentRowKey ?? (isCurrent ? activeRow(plan)?.key : null))}
                          color={tone.color}
                          onTap={() => onTapRow(name, row)}
                          onLongPress={() => onLongPressRow(name, row)}
                        />
                      ))}
                    </ol>
                    <button type="button" className="t-lk" onClick={() => onAddRow(name)}><PlusIcon size={14} />подход</button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <p className="sr-only" aria-live="polite">{reorder.announcement}</p>
      </div>
      <button type="button" className="t-second pl-add" onClick={onAddExercises}>
        <span className="ic" style={{ color: 'var(--accent)' }}><PlusIcon size={16} />упражнение</span>
      </button>
    </Sheet>
  )
}
