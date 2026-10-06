import { useMemo, useState } from 'react'
import { CheckboxIcon, CloseIcon, PlusIcon } from '../Icons'
import { api } from '../../api/client'
import type { DictionaryExercise, ExerciseDictionary } from '../../api/types'
import { findExact, searchExercises } from '../../lib/dictionary'

export interface OtherParticipant {
  sessionId: number
  label: string  // «И <label> тоже»
}

/** Adding stopped part way: `added` went in, the rest did not. */
export class AddExercisesError extends Error {
  added: string[]

  constructor(added: string[], message: string) {
    super(message)
    this.added = added
  }
}

interface Props {
  dictionary: ExerciseDictionary | null
  taken: string[]  // already in the current person's workout (or in the plan)
  takenLabel?: string  // what is written on those instead of the group
  /** The other people of a joint workout; empty when one person trains. */
  others: OtherParticipant[]
  /** Adds the exercises in this order to the current person and to the sessions in `alsoFor`;
   *  throws AddExercisesError when it stops part way. */
  onAdd: (names: string[], alsoFor: number[]) => Promise<void>
  onClose: () => void
  onDictionaryChange: (d: ExerciseDictionary) => void
}

/** «+ упражнение»: a plan for the workout in one go. A tap marks an exercise with its number
 *  in the order of taps (a second tap unmarks it); marks survive a new search; «Добавить N»
 *  adds them in that order (the handle on the list moves them later). Search by name and
 *  synonyms (case and ё/е do not matter); «Добавить новое» saves a
 *  name with its group to custom_exercises and marks it. In a joint workout «И <имя> тоже»
 *  adds the marked exercises to someone else as well; those boxes are off every time the
 *  window opens: people training together often do different exercises. */
export default function ExercisePicker({
  dictionary, taken, takenLabel = 'уже в тренировке', others, onAdd, onClose, onDictionaryChange,
}: Props) {
  const [query, setQuery] = useState('')
  const [marked, setMarked] = useState<string[]>([])
  const [alsoFor, setAlsoFor] = useState<number[]>([])
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [group, setGroup] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const items = dictionary?.exercises ?? []
  const found = useMemo(() => searchExercises(items, query), [items, query])
  const exact = query.trim() ? findExact(items, query) : undefined

  function toggleMark(name: string) {
    setMarked(prev => (prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]))
  }

  function mark(name: string) {
    setMarked(prev => (prev.includes(name) ? prev : [...prev, name]))
  }

  function toggleAlso(sessionId: number, on: boolean) {
    setAlsoFor(prev => (on ? [...prev, sessionId] : prev.filter(id => id !== sessionId)))
  }

  async function addMarked() {
    setBusy(true)
    setError('')
    try {
      await onAdd(marked, alsoFor)
    } catch (e) {
      // What went in is no longer marked; the failed one and the rest stay for another try.
      const added = e instanceof AddExercisesError ? e.added : []
      setMarked(prev => prev.filter(n => !added.includes(n)))
      setError(e instanceof Error ? e.message : 'Ошибка')
      setBusy(false)
    }
  }

  function backToSearch() {
    setAdding(false)
    setGroup('')
  }

  async function saveNew() {
    const name = newName.trim()
    if (!name || !group) return
    setBusy(true)
    setError('')
    try {
      const created = await api.post<DictionaryExercise>('/api/exercises/custom', { name, group })
      if (dictionary) onDictionaryChange({ ...dictionary, exercises: [...dictionary.exercises, created] })
      mark(created.name)
      backToSearch()
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Ошибка'
      const existing = message.startsWith('409') ? findExact(items, name) : undefined
      if (existing) {
        mark(existing.name)
        backToSearch()
      } else {
        setError(message.startsWith('409') ? 'Такое упражнение уже есть — найди его в поиске' : message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`live-picker${marked.length > 0 ? ' live-picker--with-bar' : ''}`} role="dialog" aria-label="Добавить упражнение">
      <div className="live-picker__top">
        <button type="button" className="live-icon-btn" aria-label="Закрыть" onClick={onClose}><CloseIcon /></button>
        {adding ? (
          <strong className="live-picker__heading">Новое упражнение</strong>
        ) : (
          <input
            className="form-input live-picker__search"
            placeholder="Поиск: жим, присед, бицепс…"
            aria-label="Поиск упражнения"
            value={query}
            autoFocus
            onChange={e => setQuery(e.target.value)}
          />
        )}
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}

      {adding ? (
        <div className="live-picker__new">
          <label className="form-label" htmlFor="new-exercise-name">Название</label>
          <input
            id="new-exercise-name"
            className="form-input"
            value={newName}
            autoFocus
            onChange={e => setNewName(e.target.value)}
          />
          <span className="form-label">Группа</span>
          <div className="live-chips">
            {(dictionary?.groups ?? []).map(g => (
              <button
                key={g}
                type="button"
                className={`live-chip-btn${group === g ? ' is-on' : ''}`}
                aria-pressed={group === g}
                onClick={() => setGroup(g)}
              >{g}</button>
            ))}
          </div>
          <button type="button" className="btn btn-primary live-big" disabled={busy || !newName.trim() || !group} onClick={saveNew}>
            Сохранить и отметить
          </button>
          <button type="button" className="btn btn-ghost live-big" onClick={backToSearch}>Назад к поиску</button>
        </div>
      ) : (
        <>
          {dictionary === null && <p className="hint">Загружаю словарь…</p>}
          <ul className="live-picker__list">
            {found.map(item => {
              const number = marked.indexOf(item.name) + 1
              const already = taken.includes(item.name) && number === 0
              return (
                <li key={item.name}>
                  <button
                    type="button"
                    className={number > 0 ? 'is-marked' : undefined}
                    aria-pressed={number > 0}
                    disabled={busy || already}
                    onClick={() => toggleMark(item.name)}
                  >
                    <span className="pick-mark" aria-hidden="true"><CheckboxIcon on={number > 0} size={24} /></span>
                    <span className="pick-name">{item.name}</span>
                    <em>{already ? takenLabel : item.group}</em>
                    {number > 0 && <span className="pick-ord n" aria-hidden="true">{number}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          {query.trim() && !exact && (
            <button
              type="button"
              className="btn btn-secondary live-big"
              onClick={() => { setNewName(query.trim()); setAdding(true) }}
            ><span className="ic"><PlusIcon size={16} />Добавить новое: «{query.trim()}»</span></button>
          )}
          {!query.trim() && (
            <button type="button" className="btn btn-ghost live-big" onClick={() => { setNewName(''); setAdding(true) }}>
              <span className="ic"><PlusIcon size={16} />Добавить новое</span>
            </button>
          )}
        </>
      )}

      {marked.length > 0 && !adding && (
        <div className="live-picker__bar">
          {others.map(o => (
            <label key={o.sessionId} className={`live-switch${alsoFor.includes(o.sessionId) ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                className="vh"
                checked={alsoFor.includes(o.sessionId)}
                onChange={e => toggleAlso(o.sessionId, e.target.checked)}
              />
              <CheckboxIcon on={alsoFor.includes(o.sessionId)} size={24} />
              <span>И {o.label} тоже</span>
            </label>
          ))}
          <button type="button" className="btn btn-primary live-big live-picker__add" disabled={busy} onClick={addMarked}>
            {busy ? 'Добавляю…' : `Добавить ${marked.length}`}
          </button>
        </div>
      )}
    </div>
  )
}
