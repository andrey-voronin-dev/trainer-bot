import { useEffect, useState, type CSSProperties } from 'react'
import { api } from '../../api/client'
import type {
  ExerciseDictionary, LiveWorkout, Plan, SessionsListResponse, WorkoutKind, WorkoutSession,
} from '../../api/types'
import { tg } from '../../lib/telegram'
import { dayMonth, mskShortDate } from '../../lib/time'
import { BackIcon, PlusIcon } from '../Icons'
import { personColor } from './LiveWorkout'
import ParticipantChips, { toggleParticipant, useOtherPeople } from './Participants'
import PlanEditor from './PlanEditor'

interface Props {
  me: { id: number; first_name: string }
  isTrainer: boolean
  onStarted: (live: LiveWorkout) => void
  /** Boxing or another workout written as text: saved finished at once. */
  onNoteSaved: (sessions: WorkoutSession[]) => void
  onClose: () => void
}

type Source = { plan_id: number } | { session_id: number } | null
type Step = 'who' | 'kind' | 'source'

/** What one participant starts from: their plans in the order of their queue, their last
 *  strength workouts, what is chosen and whether «Показать все» is open. */
interface PersonStart {
  plans: Plan[] | null  // null while loading
  past: WorkoutSession[]
  source: Source
  open: boolean
}

type Editing =
  | { kind: 'new'; userId: number; name: string; exercises: string[]; title: string }
  | { kind: 'edit'; userId: number; plan: Plan }

const LAST_SESSIONS = 5
const FETCHED = 10  // boxing and other note workouts are skipped: they have no exercises to repeat

const KINDS: { kind: WorkoutKind; label: string }[] = [
  { kind: 'strength', label: 'Силовая' },
  { kind: 'boxing', label: 'Бокс' },
  { kind: 'other', label: 'Другое' },
]

const sameSource = (a: Source, b: Source) =>
  a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b))

const planCaption = (plan: Plan) =>
  `${plan.exercises.length} упр. · ${plan.last_done ? `последний раз ${dayMonth(plan.last_done)}` : 'ещё не делал'}`

const sessionName = (s: WorkoutSession) =>
  s.notes || s.exercises.map(e => e.exercise).slice(0, 3).join(', ') || 'Тренировка'

/** «Руки + пресс»: the groups of the exercises from the dictionary, in their order. */
export function nameByGroups(exercises: string[], dictionary: ExerciseDictionary | null): string {
  const groups: string[] = []
  for (const name of exercises) {
    const group = dictionary?.exercises.find(d => d.name === name)?.group
    if (group && !groups.includes(group)) groups.push(group)
  }
  const text = groups.join(' + ')
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

/** Start of a workout: 1. who trains (other people only for the trainer); 2. what kind —
 *  boxing or other is a text saved at once, strength goes on to 3. «С чего начать»: for
 *  each participant their next plan is chosen already; «Показать все» opens their other
 *  plans and last workouts; «Начать» starts everyone from what is chosen for them. */
export default function LiveStart({ me, isTrainer, onStarted, onNoteSaved, onClose }: Props) {
  const [step, setStep] = useState<Step>(isTrainer ? 'who' : 'kind')
  const people = useOtherPeople(isTrainer, me.id)
  const [chosen, setChosen] = useState<number[]>([me.id])
  const [kind, setKind] = useState<WorkoutKind>('strength')
  const [notes, setNotes] = useState('')
  const [starts, setStarts] = useState<Record<number, PersonStart>>({})
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const many = chosen.length > 1
  const nameOf = (id: number) => (id === me.id ? 'Я' : people.find(p => p.id === id)?.first_name ?? `id ${id}`)
  const plansUrl = (id: number) => (id === me.id ? '/api/plans' : `/api/plans?user_id=${id}`)

  async function loadPlans(id: number): Promise<Plan[]> {
    return api.get<Plan[]>(plansUrl(id)).catch(() => [])
  }

  useEffect(() => {
    if (step !== 'source') return
    if (!dictionary) api.get<ExerciseDictionary>('/api/exercises').then(setDictionary).catch(() => {})
    for (const id of chosen.filter(id => !starts[id])) {
      setStarts(prev => ({ ...prev, [id]: { plans: null, past: [], source: null, open: false } }))
      const pastUrl = id === me.id
        ? `/api/sessions?limit=${FETCHED}&offset=0`
        : `/api/admin/clients/${id}/sessions?limit=${FETCHED}&offset=0`
      Promise.all([
        loadPlans(id),
        api.get<SessionsListResponse>(pastUrl).catch(() => ({ sessions: [], has_more: false })),
      ]).then(([plans, data]) => {
        const past = data.sessions.filter(s => (s.kind ?? 'strength') === 'strength').slice(0, LAST_SESSIONS)
        // The next plan is chosen already; without plans — «С нуля», with the last workouts in view.
        setStarts(prev => ({
          ...prev, [id]: { plans, past, source: plans[0] ? { plan_id: plans[0].id } : null, open: plans.length === 0 },
        }))
      })
    }
  }, [step])

  function update(id: number, change: (p: PersonStart) => PersonStart) {
    setStarts(prev => (prev[id] ? { ...prev, [id]: change(prev[id]) } : prev))
  }

  /** After a plan was saved or deleted: the queue again; what was chosen stays unless it is gone. */
  async function reloadPlans(id: number) {
    const plans = await loadPlans(id)
    update(id, p => {
      const gone = p.source && 'plan_id' in p.source && !plans.some(x => x.id === (p.source as { plan_id: number }).plan_id)
      return { ...p, plans, source: gone ? (plans[0] ? { plan_id: plans[0].id } : null) : p.source, open: p.open || plans.length === 0 }
    })
  }

  async function savePlan(name: string, exercises: string[]) {
    if (!editing) return
    const id = editing.userId
    if (editing.kind === 'edit') {
      await api.put<Plan>(`/api/plans/${editing.plan.id}`, { name, exercises })
    } else {
      await api.post<Plan>('/api/plans', { name, exercises, ...(id === me.id ? {} : { user_id: id }) })
    }
    tg?.HapticFeedback?.notificationOccurred('success')
    setEditing(null)
    await reloadPlans(id)
  }

  async function deletePlan() {
    if (editing?.kind !== 'edit') return
    const id = editing.userId
    await api.delete(`/api/plans/${editing.plan.id}`)
    tg?.HapticFeedback?.notificationOccurred('warning')
    setEditing(null)
    await reloadPlans(id)
  }

  async function start() {
    setBusy(true)
    setError('')
    const sources = chosen.map(user_id => ({ user_id, ...(starts[user_id]?.source ?? {}) }))
    try {
      onStarted(await api.post<LiveWorkout>('/api/live', { participants: chosen, sources }))
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Ошибка'
      if (message.startsWith('409')) {
        const running = await api.get<LiveWorkout | null>('/api/live').catch(() => null)
        if (running) { onStarted(running); return }
        setError('У кого-то из участников уже идёт незавершённая тренировка.')
      } else {
        setError(message)
      }
      setBusy(false)
    }
  }

  async function saveNote() {
    setBusy(true)
    setError('')
    try {
      const saved = await api.post<WorkoutSession[]>('/api/sessions/note', { participants: chosen, kind, notes: notes.trim() })
      tg?.HapticFeedback?.notificationOccurred('success')
      onNoteSaved(saved)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
      setBusy(false)
    }
  }

  function back() {
    if (step === 'source') setStep('kind')
    else if (step === 'kind' && isTrainer) setStep('who')
    else onClose()
  }

  const loading = chosen.some(id => !starts[id] || starts[id].plans === null)

  function option(id: number, source: Source, label: React.ReactNode, extra?: { cls?: string }) {
    const on = sameSource(starts[id]?.source ?? null, source)
    return (
      <button
        type="button"
        className={`plan-option${on ? ' is-on' : ''}${extra?.cls ? ` ${extra.cls}` : ''}`}
        aria-pressed={on}
        onClick={() => update(id, p => ({ ...p, source }))}
      >
        <span className="plan-option__dot" aria-hidden="true" />
        {label}
      </button>
    )
  }

  function planOption(id: number, plan: Plan, next: boolean, open: boolean) {
    return (
      <div key={plan.id} className="plan-line">
        {option(id, { plan_id: plan.id }, (
          <span className="plan-option__text">
            {next && <span className="plan-option__kicker">Следующий по очереди</span>}
            <span className="plan-option__name">{plan.name}</span>
            <span className="plan-option__meta">{planCaption(plan)}</span>
          </span>
        ), { cls: next ? 'plan-option--next' : undefined })}
        {open && (
          <button
            type="button"
            className="plan-line__action"
            aria-label={`Изменить план «${plan.name}»`}
            onClick={() => setEditing({ kind: 'edit', userId: id, plan })}
          >Изменить</button>
        )}
      </div>
    )
  }

  function pastOption(id: number, s: WorkoutSession) {
    const exercises = s.exercises.map(e => e.exercise)
    return (
      <div key={s.id} className="plan-line">
        {option(id, { session_id: s.id }, (
          <span className="plan-option__text">
            <span className="plan-option__date">{mskShortDate(s.started_at)} · {s.exercises.length} упр.</span>
            <span className="plan-option__name">{sessionName(s)}</span>
          </span>
        ))}
        {exercises.length > 0 && (
          <button
            type="button"
            className="plan-line__action"
            aria-label={`Сохранить как план: ${mskShortDate(s.started_at)}`}
            onClick={() => setEditing({
              kind: 'new', userId: id, title: 'Сохранить как план',
              name: nameByGroups(exercises, dictionary) || sessionName(s), exercises,
            })}
          >Сохранить как план</button>
        )}
      </div>
    )
  }

  function personBlock(id: number, index: number) {
    const person = starts[id]
    const color = personColor(index)
    if (!person || person.plans === null) {
      return (
        <section key={id} className="plan-person" aria-label={`С чего начать: ${nameOf(id)}`}>
          {many && <h3 className="plan-person__name" style={{ '--person': color } as CSSProperties}>{nameOf(id)}</h3>}
          <p className="hint">Загружаю…</p>
        </section>
      )
    }
    const [next, ...rest] = person.plans
    const chosenElsewhere = !!person.source && !(next && sameSource(person.source, { plan_id: next.id }))
    return (
      <section key={id} className="plan-person" aria-label={`С чего начать: ${nameOf(id)}`}>
        {many && <h3 className="plan-person__name" style={{ '--person': color } as CSSProperties}>{nameOf(id)}</h3>}
        {next && planOption(id, next, true, person.open)}

        {!person.open && chosenElsewhere && (() => {
          // what was picked under «Показать все» stays in view when the list is folded
          const source = person.source!
          if ('plan_id' in source) {
            const plan = rest.find(p => p.id === source.plan_id)
            return plan ? planOption(id, plan, false, false) : null
          }
          const s = person.past.find(x => x.id === source.session_id)
          return s ? pastOption(id, s) : null
        })()}
        {!person.open && !person.source && next && option(id, null, <span className="plan-option__name">С нуля</span>)}

        {person.plans.length > 0 && (
          <button
            type="button"
            className="plan-more"
            aria-expanded={person.open}
            onClick={() => update(id, p => ({ ...p, open: !p.open }))}
          >{person.open ? 'Свернуть' : 'Показать все'}</button>
        )}

        {person.open && (
          <>
            {rest.map(plan => planOption(id, plan, false, true))}
            <button
              type="button"
              className="plan-new"
              onClick={() => setEditing({ kind: 'new', userId: id, title: 'Новый план', name: '', exercises: [] })}
            ><span className="ic"><PlusIcon size={16} />Новый план</span></button>

            <h4 className="live-start__sub">Прошедшие</h4>
            {person.past.length === 0 && <p className="hint">Завершённых тренировок пока нет</p>}
            {person.past.map(s => pastOption(id, s))}

            {option(id, null, <span className="plan-option__name">С нуля</span>, { cls: 'plan-option--blank' })}
          </>
        )}
      </section>
    )
  }

  return (
    <div className={`live live--start${step === 'source' ? ' live--start-bar' : ''}`}>
      <header className="live__top">
        <button type="button" className="live-icon-btn" aria-label="Назад" onClick={back}><BackIcon /></button>
        <div className="live__title"><strong>Новая тренировка</strong></div>
      </header>

      {error && step !== 'source' && <p className="form-error" role="alert">{error}</p>}

      {step === 'who' && (
        <section className="live-start">
          <h2>Кто тренируется</h2>
          <ParticipantChips meId={me.id} people={people} chosen={chosen} onToggle={id => setChosen(prev => toggleParticipant(prev, id))} />
          <button type="button" className="btn btn-primary live-big" onClick={() => setStep('kind')}>Дальше</button>
        </section>
      )}

      {step === 'kind' && (
        <section className="live-start">
          <h2>Что за тренировка</h2>
          <div className="live-kinds live-kinds--three" role="radiogroup" aria-label="Вид тренировки">
            {KINDS.map(k => (
              <button
                key={k.kind}
                type="button"
                role="radio"
                aria-checked={kind === k.kind}
                className={`live-kind live-kind--${k.kind}${kind === k.kind ? ' is-on' : ''}`}
                onClick={() => setKind(k.kind)}
              >{k.label}</button>
            ))}
          </div>

          {kind === 'strength' ? (
            <button type="button" className="btn btn-primary live-big" onClick={() => setStep('source')}>
              Дальше
            </button>
          ) : (
            <>
              <label className="live-start__sub" htmlFor="note-workout-text">Что делали</label>
              <textarea
                id="note-workout-text"
                className="form-input live-note-input"
                placeholder={kind === 'boxing' ? '3 раунда на мешке, 2 раунда спарринг…' : 'Йога 40 минут, бег 5 км…'}
                value={notes}
                maxLength={512}
                rows={5}
                onChange={e => setNotes(e.target.value)}
              />
              <button type="button" className="btn btn-primary live-big" disabled={busy || !notes.trim()} onClick={saveNote}>
                {busy ? 'Сохраняю…' : 'Сохранить'}
              </button>
            </>
          )}
        </section>
      )}

      {step === 'source' && (
        <section className="live-start">
          <h2>С чего начать</h2>
          {chosen.map(personBlock)}

          <div className="live-start__bar">
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="button" className="btn btn-primary live-big" disabled={busy || loading} onClick={start}>
              {busy ? 'Начинаю…' : 'Начать'}
            </button>
          </div>
        </section>
      )}

      {editing && (
        <PlanEditor
          title={editing.kind === 'edit' ? 'Изменить план' : editing.title}
          name={editing.kind === 'edit' ? editing.plan.name : editing.name}
          exercises={editing.kind === 'edit' ? editing.plan.exercises : editing.exercises}
          dictionary={dictionary}
          onDictionaryChange={setDictionary}
          onSave={savePlan}
          onDelete={editing.kind === 'edit' ? deletePlan : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
