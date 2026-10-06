import { useState } from 'react'
import type { Effort } from '../../api/types'
import { EFFORT_LABELS } from '../../lib/sets'
import Sheet from './Sheet'

export interface Marks {
  warmup: boolean
  effort: Effort | null
  note: string | null
}

interface Props {
  exercise: string
  setLabel: string | null  // «подход 3»; null when there is no set to mark
  initial: Marks
  onSave: (marks: Marks) => void
  onClose: () => void
}

/** «Пометки» (TR20, CL14): this set is a warm-up; how the exercise went (легко / отказ с
 *  первого / с помощью); a note. Nothing is sent until «Сохранить». */
export default function MarksSheet({ exercise, setLabel, initial, onSave, onClose }: Props) {
  const [warmup, setWarmup] = useState(initial.warmup)
  const [effort, setEffort] = useState<Effort | null>(initial.effort)
  const [note, setNote] = useState(initial.note ?? '')

  return (
    <Sheet title="Пометки" subtitle={[exercise, setLabel].filter(Boolean).join(' · ')} onClose={onClose} tall>
      {setLabel && (
        <>
          <span className="t-l">Этот подход</span>
          <button type="button" className="mk t-c4" aria-pressed={warmup} onClick={() => setWarmup(w => !w)}>Разминка</button>
        </>
      )}
      <span className="t-l">Упражнение</span>
      <div className="mk-row" role="group" aria-label="Как прошло упражнение">
        {(Object.keys(EFFORT_LABELS) as Effort[]).map(e => (
          <button
            key={e}
            type="button"
            className="mk t-c4"
            aria-pressed={effort === e}
            onClick={() => setEffort(effort === e ? null : e)}
          >{EFFORT_LABELS[e]}</button>
        ))}
      </div>
      <label className="t-l" htmlFor="exercise-note">Заметка</label>
      <textarea
        id="exercise-note"
        className="t-field mk-note"
        value={note}
        maxLength={512}
        onChange={e => setNote(e.target.value)}
      />
      <button
        type="button"
        className="t-main"
        onClick={() => onSave({ warmup, effort, note: note.trim() || null })}
      >Сохранить</button>
    </Sheet>
  )
}
