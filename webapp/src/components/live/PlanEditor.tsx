import { useRef, useState } from 'react'
import { errorText } from '../../api/client'
import type { ExerciseDictionary } from '../../api/types'
import { toneOf } from '../../lib/people'
import { GripIcon, PlusIcon, TrashIcon } from '../Icons'
import ExercisePicker from './ExercisePicker'
import { lastTopText, useLastTops } from './lastTops'
import Sheet from './Sheet'
import { useDragReorder } from './useDragReorder'

interface Props {
  title: string  // «Новый план», «Изменить план», «Сохранить как план»
  name: string
  exercises: string[]
  /** Whose plan: the name is shown next to the title when it is someone else's. */
  owner: { id: number; name: string | null }
  meId: number
  dictionary: ExerciseDictionary | null
  onDictionaryChange: (d: ExerciseDictionary) => void
  onSave: (name: string, exercises: string[]) => Promise<void>
  /** «Удалить план», asked inside the app first; absent for a plan not saved yet. */
  onDelete?: () => Promise<void>
  onClose: () => void
}

/** A plan in one sheet (TR07, CL05): the name, the exercises in order with their number and
 *  «прошлый раз», a bin and the same handle as during a workout; «Добавить упражнение» opens
 *  the window of exercises. */
export default function PlanEditor({
  title, name: initialName, exercises: initialExercises, owner, meId, dictionary, onDictionaryChange, onSave, onDelete, onClose,
}: Props) {
  const [name, setName] = useState(initialName)
  const [exercises, setExercises] = useState(initialExercises)
  const [picking, setPicking] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const tops = useLastTops(owner.id, meId)
  const tone = toneOf(owner.id === meId)

  const reorder = useDragReorder({
    keys: exercises,
    onMove: setExercises,
    visibleArea: () => {
      const box = list.current?.getBoundingClientRect()
      return { top: box?.top ?? 0, bottom: box?.bottom ?? window.innerHeight }
    },
  })

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <>
      <Sheet
        title={title}
        tall
        onClose={onClose}
        aside={owner.name && <span className="t-l" style={{ color: tone.color }}>{owner.name}</span>}
      >
        {error && !asking && <p className="t-err" role="alert">{error}</p>}
        <label className="t-l" htmlFor="plan-name">Название</label>
        <input
          id="plan-name"
          className="t-field"
          value={name}
          maxLength={128}
          placeholder="Ноги, Руки + пресс…"
          onChange={e => setName(e.target.value)}
        />
        <span className="t-l">Упражнения плана</span>
        <div className="t-sheet__body" ref={list}>
          {exercises.length === 0 && <p className="t-s">Пока пусто — добавь упражнения</p>}
          <ol className={`pe-list${reorder.dragging ? ' t-drag-list--dragging' : ''}`} aria-label="Упражнения плана">
            {exercises.map((exercise, i) => (
              <li
                key={exercise}
                className={`pe-row t-c6${reorder.dragging === exercise ? ' is-dragging' : ''}`}
                {...reorder.itemProps(exercise)}
              >
                <span className="n n32 pe-row__no" aria-hidden="true">{i + 1}</span>
                <span className="pe-row__text">
                  <span className="t-bs pe-row__name">{exercise}</span>
                  <span className="t-s t-tn">{tops ? lastTopText(tops[exercise]) : ''}</span>
                </span>
                <button
                  type="button"
                  className="t-grip"
                  aria-label={`Убрать «${exercise}»`}
                  onClick={() => setExercises(prev => prev.filter(n => n !== exercise))}
                ><TrashIcon /></button>
                <button className="t-grip" aria-label="Переместить упражнение" {...reorder.handleProps(exercise)}>
                  <GripIcon />
                </button>
              </li>
            ))}
          </ol>
          <p className="sr-only" aria-live="polite">{reorder.announcement}</p>
          <button type="button" className="t-lk" onClick={() => setPicking(true)}><PlusIcon size={14} />Добавить упражнение</button>
        </div>
        <button
          type="button"
          className="t-main pe-save"
          disabled={busy || !name.trim() || exercises.length === 0}
          onClick={() => run(() => onSave(name.trim(), exercises))}
        >{busy && !asking ? 'Сохраняю…' : 'Сохранить'}</button>
        {onDelete && (
          <button type="button" className="t-lk t-lk--danger" onClick={() => setAsking(true)}>Удалить план</button>
        )}
      </Sheet>

      {picking && (
        <ExercisePicker
          dictionary={dictionary}
          taken={exercises}
          takenLabel="уже в плане"
          tops={tops}
          others={[]}
          onAdd={async names => {
            setExercises(prev => [...prev, ...names.filter(n => !prev.includes(n))])
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
          onDictionaryChange={onDictionaryChange}
        />
      )}

      {asking && onDelete && (
        <Sheet title={`Удалить план «${initialName}»?`} onClose={() => setAsking(false)} noClose>
          <p className="t-s">Тренировки, сделанные по нему, останутся.</p>
          {error && <p className="t-err" role="alert">{error}</p>}
          <button
            type="button"
            className="t-second"
            style={{ color: 'var(--danger)' }}
            disabled={busy}
            onClick={() => run(async () => { await onDelete(); setAsking(false) })}
          >{busy ? 'Удаляю…' : 'Удалить'}</button>
          <button type="button" className="t-second" onClick={() => setAsking(false)}>Отмена</button>
        </Sheet>
      )}
    </>
  )
}
