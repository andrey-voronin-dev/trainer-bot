import { useRef, useState } from 'react'
import type { ExerciseDictionary } from '../../api/types'
import { CloseIcon, GripIcon, PlusIcon } from '../Icons'
import ExercisePicker from './ExercisePicker'
import Sheet from './Sheet'
import { useDragReorder } from './useDragReorder'

interface Props {
  title: string  // «Новый план», «Изменить план»
  name: string
  exercises: string[]
  dictionary: ExerciseDictionary | null
  onDictionaryChange: (d: ExerciseDictionary) => void
  onSave: (name: string, exercises: string[]) => Promise<void>
  /** «Удалить план», asked inside the app first; absent for a plan not saved yet. */
  onDelete?: () => Promise<void>
  onClose: () => void
}

/** A plan in one window: its name, its exercises in order — added with the same window of
 *  ticks as during a workout, moved by the same handle, ✕ takes one out. */
export default function PlanEditor({
  title, name: initialName, exercises: initialExercises, dictionary, onDictionaryChange, onSave, onDelete, onClose,
}: Props) {
  const [name, setName] = useState(initialName)
  const [exercises, setExercises] = useState(initialExercises)
  const [picking, setPicking] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const top = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)

  const reorder = useDragReorder({
    keys: exercises,
    onMove: setExercises,
    visibleArea: () => ({
      top: top.current?.getBoundingClientRect().bottom ?? 0,
      bottom: bar.current?.getBoundingClientRect().top ?? window.innerHeight,
    }),
  })

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
      setBusy(false)
    }
  }

  return (
    <>
      <div className="live-picker live-picker--with-bar plan-editor" role="dialog" aria-label={title}>
        <div className="live-picker__top" ref={top}>
          <button type="button" className="live-icon-btn" aria-label="Закрыть" onClick={onClose}><CloseIcon /></button>
          <strong className="live-picker__heading">{title}</strong>
        </div>

        {error && !asking && <p className="form-error" role="alert">{error}</p>}

        <label className="form-label" htmlFor="plan-name">Название</label>
        <input
          id="plan-name"
          className="form-input plan-editor__name"
          value={name}
          maxLength={128}
          placeholder="Ноги, Руки + пресс…"
          onChange={e => setName(e.target.value)}
        />

        <h3 className="live-start__sub">Упражнения</h3>
        {exercises.length === 0 && <p className="hint">Пока пусто — добавь упражнения</p>}
        <ol className={`plan-exercises${reorder.dragging ? ' ex-list--dragging' : ''}`} aria-label="Упражнения плана">
          {exercises.map((exercise, i) => (
            <li
              key={exercise}
              className={`plan-ex${reorder.dragging === exercise ? ' plan-ex--dragging' : ''}`}
              {...reorder.itemProps(exercise)}
            >
              <span className="plan-ex__num">{i + 1}</span>
              <span className="plan-ex__name">{exercise}</span>
              <button
                type="button"
                className="plan-ex__remove"
                aria-label={`Убрать «${exercise}»`}
                onClick={() => setExercises(prev => prev.filter(n => n !== exercise))}
              ><CloseIcon size={16} /></button>
              <button className="ex__drag" aria-label="Переместить упражнение" {...reorder.handleProps(exercise)}>
                <GripIcon />
              </button>
            </li>
          ))}
        </ol>
        <p className="sr-only" aria-live="polite">{reorder.announcement}</p>
        <button type="button" className="btn btn-secondary live-big" onClick={() => setPicking(true)}><span className="ic"><PlusIcon size={16} />Упражнения</span></button>
        {onDelete && (
          <button type="button" className="live-text-danger plan-editor__delete" onClick={() => setAsking(true)}>
            Удалить план
          </button>
        )}

        {!picking && !asking && (
          <div className="live-picker__bar" ref={bar}>
            <button
              type="button"
              className="btn btn-primary live-big live-picker__add"
              disabled={busy || !name.trim() || exercises.length === 0}
              onClick={() => run(() => onSave(name.trim(), exercises))}
            >{busy ? 'Сохраняю…' : 'Сохранить'}</button>
          </div>
        )}
      </div>

      {picking && (
        <ExercisePicker
          dictionary={dictionary}
          taken={exercises}
          takenLabel="уже в плане"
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
        <Sheet title={`Удалить план «${initialName}»?`} onClose={() => setAsking(false)}>
          <p className="hint">Тренировки, сделанные по нему, останутся.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button
            type="button"
            className="btn btn-secondary live-big live-danger"
            disabled={busy}
            onClick={() => run(async () => { await onDelete(); setAsking(false) })}
          >{busy ? 'Удаляю…' : 'Удалить'}</button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setAsking(false)}>Отмена</button>
        </Sheet>
      )}
    </>
  )
}
