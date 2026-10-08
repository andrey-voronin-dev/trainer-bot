import type { CSSProperties } from 'react'
import type { LiveSession } from '../../api/types'
import type { ExercisePlan, Row } from '../../lib/liveRows'
import { toneOf } from '../../lib/people'
import { plural } from '../../lib/plural'
import Digits from '../Digits'
import Sheet from './Sheet'
import { dsegNumber } from './SetRow'

interface Props {
  sessions: LiveSession[]
  meId: number
  planOf: (sessionId: number, exercise: string) => ExercisePlan | undefined
  labelOf: (s: LiveSession) => string | null  // whose card; null when one person trains
  subtitle: string  // «руки · 04.10 · 18:32 – 19:44»
  unsaved: number
  busy: boolean
  onFinish: () => void
  onBack: () => void
  onDelete: () => void
}

/** Sets of an exercise as on the board: «12 × 10 ×5», «80 × 8, 85 × 6». */
function setsLine(rows: Row[]): string {
  const groups: { text: string; n: number }[] = []
  for (const r of rows) {
    const text = `${dsegNumber(r.weight ?? 0)} × ${r.reps}`
    const last = groups[groups.length - 1]
    if (last && last.text === text) last.n += 1
    else groups.push({ text, n: 1 })
  }
  return groups.map(g => g.text + (g.n > 1 ? ` ×${g.n}` : '')).join(', ')
}

/** «Завершить тренировку?» (TR13, CL09): per person how many sets and exercises, the exercises
 *  with their sets or «не начато», then «Завершить и сохранить», «Вернуться к тренировке» and
 *  «Удалить тренировку целиком». */
export default function FinishSheet({ sessions, meId, planOf, labelOf, subtitle, unsaved, busy, onFinish, onBack, onDelete }: Props) {
  const people = sessions.map(s => {
    const exercises = s.exercises.map(ex => ({
      name: ex.exercise,
      // recorded on the phone counts: a set still on its way is sent before the workout ends
      rows: (planOf(s.session_id, ex.exercise)?.rows ?? []).filter(r => r.status === 'saved' || r.status === 'saving'),
    }))
    const sets = exercises.reduce((n, ex) => n + ex.rows.filter(r => r.side !== 'L').length, 0)
    const done = exercises.filter(ex => ex.rows.length > 0).length
    return { s, tone: toneOf(s.user.id === meId), label: labelOf(s), exercises, sets, done }
  })
  const one = people.length === 1
  const sending = people.reduce((n, p) => n + p.exercises.reduce((m, ex) => m + ex.rows.filter(r => r.status === 'saving' && r.side !== 'L').length, 0), 0)

  return (
    <Sheet title="Завершить тренировку?" subtitle={subtitle} onClose={onBack} tall noClose>
      <div className="t-sheet__body">
        <div className={`fs-cards${one ? ' fs-cards--one' : ''}`}>
          {people.map(p => (
            <div
              key={p.s.session_id}
              className="fs-card t-c6"
              style={{ borderColor: p.tone.color, '--g': p.tone.ghost, color: p.tone.color } as CSSProperties}
            >
              {p.label && <span className="t-l" style={{ color: p.tone.color }}>{p.label}</span>}
              <span className="fs-main">
                <Digits value={p.sets} cells={2} className="tb fs-sets" label={`${p.sets}`} />
                <span className="t-s">{plural(p.sets, ['подход', 'подхода', 'подходов'])}</span>
              </span>
              <span className="fs-sub">
                <Digits value={p.done} cells={2} className="tb fs-ex" label={`${p.done}`} />
                <span className="t-s">{plural(p.done, ['упражнение', 'упражнения', 'упражнений'])}</span>
              </span>
            </div>
          ))}
        </div>
        {people.map(p => (
          <div key={p.s.session_id} className="fs-list">
            {p.label && people.length > 1 && <span className="t-l">{p.label}</span>}
            {p.sets === 0 && <p className="t-s">Нет ни одного подхода — эта тренировка не сохранится</p>}
            {p.exercises.map(ex => (ex.rows.length > 0 ? (
              <div key={ex.name} className="fs-ln">
                <span>{ex.name}</span>
                <span className="n n24">{setsLine(ex.rows)}</span>
              </div>
            ) : (
              <div key={ex.name} className="fs-ln" style={{ color: 'var(--accent)' }}>
                <span>{ex.name}</span>
                <span>не начато</span>
              </div>
            )))}
          </div>
        ))}
        {sending > 0 && (
          <p className="t-s">
            {sending} {plural(sending, ['подход ещё отправляется', 'подхода ещё отправляются', 'подходов ещё отправляются'])} —
            уйдут перед завершением
          </p>
        )}
        {unsaved > 0 && (
          <p className="t-err">
            {unsaved} {plural(unsaved, ['подход', 'подхода', 'подходов'])} не {unsaved === 1 ? 'сохранён' : 'сохранены'} —
            вернись и нажми «повторить»
          </p>
        )}
      </div>
      <button type="button" className="t-main" disabled={busy} onClick={onFinish}>
        {busy ? 'Завершаю…' : 'Завершить и сохранить'}
      </button>
      <button type="button" className="t-second" onClick={onBack}>Вернуться к тренировке</button>
      <button type="button" className="t-lk t-lk--danger" disabled={busy} onClick={onDelete}>Удалить тренировку целиком</button>
    </Sheet>
  )
}
