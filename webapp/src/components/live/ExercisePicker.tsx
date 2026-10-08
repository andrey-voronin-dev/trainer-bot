import { useMemo, useState, type CSSProperties } from 'react'
import { api, errorText } from '../../api/client'
import type { DictionaryExercise, ExerciseDictionary, LastTop } from '../../api/types'
import { findExact, searchExercises } from '../../lib/dictionary'
import { CheckboxIcon, PlusIcon, SearchIcon } from '../Icons'
import { lastTopText } from './lastTops'
import Sheet from './Sheet'

export interface OtherParticipant {
  sessionId: number
  label: string  // «И <label> тоже»
  color?: string  // the person's colour: amber for «я», blue for the second one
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
  takenLabel?: string  // what is written on those instead of «прошлый раз»
  /** «прошлый раз …» of the person, by exercise; null while loading. */
  tops?: Record<string, LastTop> | null
  /** Whose workout it is, next to the title, when several people train. */
  who?: { label: string; color: string } | null
  /** The other people of a joint workout; empty when one person trains. */
  others: OtherParticipant[]
  /** Adds the exercises in this order to the current person and to the sessions in `alsoFor`;
   *  throws AddExercisesError when it stops part way. */
  onAdd: (names: string[], alsoFor: number[]) => Promise<void>
  onClose: () => void
  onDictionaryChange: (d: ExerciseDictionary) => void
}

/** «Добавить упражнения» (TR12, CL08): a plan for the workout in one go. A tap ticks an exercise
 *  and gives it its number in the order of taps (a second tap unticks it); ticks survive a new
 *  search and another group; «Добавить N» adds them in that order (the handle in the plan moves
 *  them later). Search by name and synonyms (case and ё/е do not matter), filter by muscle
 *  group; every row says «прошлый раз …». «Новое упражнение» saves a
 *  name with its group to custom_exercises and marks it. In a joint workout «И <имя> тоже»
 *  adds the marked exercises to someone else as well; those boxes are off every time the
 *  window opens: people training together often do different exercises. */
export default function ExercisePicker({
  dictionary, taken, takenLabel = 'уже в тренировке', tops = null, who = null, others, onAdd, onClose, onDictionaryChange,
}: Props) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')  // a muscle group; '' = all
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
      setError(errorText(e))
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
        setError(message.startsWith('409') ? 'Такое упражнение уже есть — найди его в поиске' : errorText(e))
      }
    } finally {
      setBusy(false)
    }
  }

  const groups = dictionary?.groups ?? []
  const shown = filter ? found.filter(item => item.group === filter) : found

  return (
    <Sheet
      title="Добавить упражнения"
      tall
      onClose={onClose}
      aside={who && <span className="t-l" style={{ color: who.color }}>{who.label}</span>}
    >
      {error && <p className="t-err" role="alert">{error}</p>}

      {adding ? (
        <div className="t-sheet__body pk-new">
          <span className="t-h2">Новое упражнение</span>
          <label className="t-l" htmlFor="new-exercise-name">Название</label>
          <input
            id="new-exercise-name"
            className="t-field"
            value={newName}
            autoFocus
            onChange={e => setNewName(e.target.value)}
          />
          <span className="t-l">Группа</span>
          <div className="pk-filters pk-filters--wrap">
            {groups.map(g => (
              <button
                key={g}
                type="button"
                className="pk-f"
                aria-pressed={group === g}
                onClick={() => setGroup(g)}
              >{g}</button>
            ))}
          </div>
          <button type="button" className="t-main" disabled={busy || !newName.trim() || !group} onClick={saveNew}>
            Сохранить и отметить
          </button>
          <button type="button" className="t-second" onClick={backToSearch}>Назад к поиску</button>
        </div>
      ) : (
        <>
          <label className="t-search">
            <span><SearchIcon size={20} /></span>
            <input
              placeholder="Поиск: жим, присед, бицепс…"
              aria-label="Поиск упражнения"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </label>
          {groups.length > 0 && (
            <div className="pk-filters" role="group" aria-label="Группы мышц">
              {['', ...groups].map(g => (
                <button key={g || 'all'} type="button" className="pk-f" aria-pressed={filter === g} onClick={() => setFilter(g)}>
                  {g || 'все'}
                </button>
              ))}
            </div>
          )}
          <div className="t-sheet__body">
            {dictionary === null && <p className="t-s">Загружаю словарь…</p>}
            <ul className="pk-list" aria-label="Упражнения">
              {shown.map(item => {
                const number = marked.indexOf(item.name) + 1
                const already = taken.includes(item.name) && number === 0
                return (
                  <li key={item.name}>
                    <button
                      type="button"
                      className={`pk-item t-c6${number > 0 ? ' is-marked' : ''}${already ? ' is-taken' : ''}`}
                      aria-pressed={number > 0}
                      disabled={busy || already}
                      onClick={() => toggleMark(item.name)}
                    >
                      <span className="pick-mark" aria-hidden="true"><CheckboxIcon on={number > 0} size={24} /></span>
                      <span className="pk-item__text">
                        <span className="t-bs pick-name">{item.name}</span>
                        <span className="t-s t-tn">{already ? takenLabel : tops ? lastTopText(tops[item.name]) : item.group}</span>
                      </span>
                      {number > 0 && <span className="pick-ord n n32" aria-hidden="true">{number}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
            <button
              type="button"
              className="t-lk"
              onClick={() => { setNewName(query.trim()); setAdding(true) }}
            ><PlusIcon size={14} />{query.trim() && !exact ? `Новое упражнение: «${query.trim()}»` : 'Новое упражнение'}</button>
          </div>
          {marked.length > 0 && (
            <div className="pk-bar">
              {others.map(o => (
                <label key={o.sessionId} className={`t-check${alsoFor.includes(o.sessionId) ? ' is-on' : ''}`} style={{ '--c': o.color ?? 'var(--blue)' } as CSSProperties}>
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
              <button type="button" className="t-main pk-add" disabled={busy} onClick={addMarked}>
                {busy ? 'Добавляю…' : <>Добавить{' '}<span className="n n32">{marked.length}</span></>}
              </button>
            </div>
          )}
        </>
      )}
    </Sheet>
  )
}
