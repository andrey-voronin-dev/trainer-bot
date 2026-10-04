import { useMemo, useState } from 'react'
import { api } from '../../api/client'
import type { DictionaryExercise, ExerciseDictionary } from '../../api/types'
import { findExact, searchExercises } from '../../lib/dictionary'

export interface OtherParticipant {
  sessionId: number
  label: string  // «И <label> тоже»
}

interface Props {
  dictionary: ExerciseDictionary | null
  taken: string[]  // already in the current person's workout
  /** The other people of a joint workout; empty when one person trains. */
  others: OtherParticipant[]
  /** The exercise goes to the current person and to the sessions in `alsoFor`. */
  onPick: (name: string, alsoFor: number[]) => Promise<void>
  onClose: () => void
  onDictionaryChange: (d: ExerciseDictionary) => void
}

/** «+ упражнение»: search the dictionary by name and synonyms (case and ё/е do not
 *  matter); «Добавить новое» saves a name with its group to custom_exercises. The exercise
 *  goes to the current person only; in a joint workout «И <имя> тоже» adds it to someone
 *  else as well. Those boxes are off every time the window opens: people training together
 *  often do different exercises. */
export default function ExercisePicker({ dictionary, taken, others, onPick, onClose, onDictionaryChange }: Props) {
  const [query, setQuery] = useState('')
  const [alsoFor, setAlsoFor] = useState<number[]>([])
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [group, setGroup] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const items = dictionary?.exercises ?? []
  const found = useMemo(() => searchExercises(items, query), [items, query])
  const exact = query.trim() ? findExact(items, query) : undefined

  async function pick(name: string) {
    setBusy(true)
    setError('')
    try {
      await onPick(name, alsoFor)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
      setBusy(false)
    }
  }

  function toggleAlso(sessionId: number, on: boolean) {
    setAlsoFor(prev => (on ? [...prev, sessionId] : prev.filter(id => id !== sessionId)))
  }

  async function addNew() {
    const name = newName.trim()
    if (!name || !group) return
    setBusy(true)
    setError('')
    try {
      const created = await api.post<DictionaryExercise>('/api/exercises/custom', { name, group })
      if (dictionary) onDictionaryChange({ ...dictionary, exercises: [...dictionary.exercises, created] })
      await onPick(created.name, alsoFor)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Ошибка'
      const existing = message.startsWith('409') ? findExact(items, name) : undefined
      if (existing) { await pick(existing.name); return }
      setError(message.startsWith('409') ? 'Такое упражнение уже есть — найди его в поиске' : message)
      setBusy(false)
    }
  }

  return (
    <div className="live-picker" role="dialog" aria-label="Добавить упражнение">
      <div className="live-picker__top">
        <button type="button" className="live-icon-btn" aria-label="Закрыть" onClick={onClose}>✕</button>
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

      {others.map(o => (
        <label key={o.sessionId} className="live-switch">
          <input
            type="checkbox"
            checked={alsoFor.includes(o.sessionId)}
            onChange={e => toggleAlso(o.sessionId, e.target.checked)}
          />
          <span>И {o.label} тоже</span>
        </label>
      ))}

      {error && <p className="form-error">{error}</p>}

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
          <button type="button" className="btn btn-primary live-big" disabled={busy || !newName.trim() || !group} onClick={addNew}>
            Добавить и выбрать
          </button>
          <button type="button" className="btn btn-ghost live-big" onClick={() => setAdding(false)}>Назад к поиску</button>
        </div>
      ) : (
        <>
          {dictionary === null && <p className="hint">Загружаю словарь…</p>}
          <ul className="live-picker__list">
            {found.map(item => {
              const already = taken.includes(item.name)
              return (
                <li key={item.name}>
                  <button type="button" disabled={busy || already} onClick={() => pick(item.name)}>
                    <span>{item.name}</span>
                    <em>{already ? 'уже в тренировке' : item.group}</em>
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
            >+ Добавить новое: «{query.trim()}»</button>
          )}
          {!query.trim() && (
            <button type="button" className="btn btn-ghost live-big" onClick={() => { setNewName(''); setAdding(true) }}>
              + Добавить новое
            </button>
          )}
        </>
      )}
    </div>
  )
}
