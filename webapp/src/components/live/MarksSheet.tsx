import { useState } from 'react'
import type { Effort } from '../../api/types'
import type { SetMarks } from '../../lib/liveRows'
import { EFFORT_LABELS } from '../../lib/sets'
import { confirmAction } from '../../lib/telegram'
import Sheet from './Sheet'

/** A set of the exercise as the sheet lists it. */
export interface MarkableSet extends SetMarks {
  key: string
  label: string  // «2», «2п»
}

interface Props {
  exercise: string
  sets: MarkableSet[]
  initialKey: string  // the set on the scoreboard
  onSave: (changed: (SetMarks & { key: string })[]) => void
  onClose: () => void
}

const same = (a: SetMarks, b: SetMarks) => a.warmup === b.warmup && a.effort === b.effort && a.note === b.note

/** «Пометки» (TR20, CL14), per set: which set, warm-up, how it went (легко / отказ с первого /
 *  с помощью), a note. Starts on the set on the scoreboard; the row of numbers switches to
 *  another one, and what was ticked on each stays until «Сохранить» sends all of them. */
export default function MarksSheet({ exercise, sets, initialKey, onSave, onClose }: Props) {
  const [key, setKey] = useState(initialKey)
  const [drafts, setDrafts] = useState<Record<string, SetMarks>>(() =>
    Object.fromEntries(sets.map(s => [s.key, { warmup: s.warmup, effort: s.effort, note: s.note }])))
  const current = drafts[key]
  const change = (patch: Partial<SetMarks>) => setDrafts(d => ({ ...d, [key]: { ...d[key], ...patch } }))

  const changes = () => sets
    .map(s => ({ key: s.key, ...drafts[s.key], note: drafts[s.key].note?.trim() || null }))
    .filter(d => !same(d, sets.find(s => s.key === d.key)!))

  function save() {
    onSave(changes())
  }

  /** ✕ or a tap past the sheet: what was ticked is not lost without a question. */
  async function close() {
    const changed = changes()
    if (changed.length === 0) { onClose(); return }
    if (await confirmAction('Сохранить пометки?')) onSave(changed)
    else onClose()
  }

  const label = sets.find(s => s.key === key)?.label ?? ''
  return (
    <Sheet title="Пометки" subtitle={`${exercise} · подход ${label}`} onClose={close} tall>
      <span className="t-l">Подход</span>
      <div className="mk-sets" role="group" aria-label="Подход">
        {sets.map(s => {
          const d = drafts[s.key]
          return (
            <button
              key={s.key}
              type="button"
              className={`mk mk-set t-c4${d.effort || d.note || d.warmup ? ' mk-set--marked' : ''}`}
              aria-pressed={s.key === key}
              aria-label={`Подход ${s.label}`}
              onClick={() => setKey(s.key)}
            >{s.label}</button>
          )
        })}
      </div>
      <button type="button" className="mk t-c4" aria-pressed={current.warmup} onClick={() => change({ warmup: !current.warmup })}>
        Разминка
      </button>
      <div className="mk-row" role="group" aria-label="Как прошёл подход">
        {(Object.keys(EFFORT_LABELS) as Effort[]).map(e => (
          <button
            key={e}
            type="button"
            className="mk t-c4"
            aria-pressed={current.effort === e}
            onClick={() => change({ effort: current.effort === e ? null : e })}
          >{EFFORT_LABELS[e]}</button>
        ))}
      </div>
      <label className="t-l" htmlFor="set-note">Заметка к подходу</label>
      <textarea
        id="set-note"
        className="t-field mk-note"
        value={current.note ?? ''}
        maxLength={512}
        onChange={e => change({ note: e.target.value })}
      />
      <button type="button" className="t-main" onClick={save}>Сохранить</button>
    </Sheet>
  )
}
