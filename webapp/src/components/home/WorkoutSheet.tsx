import { useState } from 'react'
import type { WorkoutSession } from '../../api/types'
import { workoutDetails } from '../../lib/workouts'
import Sheet from '../live/Sheet'
import SessionCard from '../SessionCard'

interface Props {
  session: WorkoutSession
  title: string  // «Силовая · Ноги + пресс»
  day: string
  /** Where the workout is edited: '/api' for your own, '/api/admin/clients/{id}' for a client's. */
  apiPrefix?: string
  onChanged: () => void
  onClose: () => void
}

/** A whole workout from the calendar (TR01, CL01): «02.10 · 1:20 · 19 подходов», each exercise
 *  with its sets; boxing and other — their text. «Изменить» opens the editor of the workout. */
export default function WorkoutSheet({ session, title, day, apiPrefix = '/api', onChanged, onClose }: Props) {
  const [editing, setEditing] = useState(false)
  const { meta, lines } = workoutDetails(session, day)

  if (editing) {
    return (
      <Sheet title="Изменить тренировку" onClose={() => setEditing(false)} tall>
        <div className="t-sheet__body">
          <SessionCard
            session={session}
            apiPrefix={apiPrefix}
            startEditing
            onDone={() => setEditing(false)}
            onUpdated={onChanged}
            onDeleted={() => { onChanged(); onClose() }}
          />
        </div>
      </Sheet>
    )
  }

  return (
    <Sheet title={title} subtitle={meta} onClose={onClose} noClose>
      <div className="t-sheet__body hw-lines">
        {lines.map((l, i) => (
          <div key={i} className="hw-line t-b">
            <span>{l.name}</span>
            {l.value && <span className="t-tn hw-value">{l.value}</span>}
          </div>
        ))}
      </div>
      <div className="hw-btns">
        <button type="button" className="t-second hw-edit" onClick={() => setEditing(true)}>Изменить</button>
        <button type="button" className="t-second" onClick={onClose}>Закрыть</button>
      </div>
    </Sheet>
  )
}
