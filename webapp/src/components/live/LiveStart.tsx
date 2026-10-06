import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { api } from '../../api/client'
import type {
  AdminBookingSlot, ExerciseDictionary, LiveWorkout, Plan, SessionsListResponse, WorkoutKind, WorkoutSession,
} from '../../api/types'
import { toneOf, type PersonTone } from '../../lib/people'
import { plural } from '../../lib/plural'
import { tg } from '../../lib/telegram'
import { dayMonth, daysBetween, mskDate, utc } from '../../lib/time'
import Digits from '../Digits'
import { ChevronIcon, CloseIcon, PlusIcon } from '../Icons'
import ClientSheet from './ClientSheet'
import { useOtherPeople } from './Participants'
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

const exercisesCount = (n: number) => `${n} ${plural(n, ['упражнение', 'упражнения', 'упражнений'])}`
const daysAgoCaption = (days: number) => (days === 0 ? 'сегодня' : plural(days, ['день назад', 'дня назад', 'дней назад']))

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

/** Today's booking closest ahead (or the one going on now): the default client of the trainer. */
function nearestBooked(booked: AdminBookingSlot[], now = Date.now()): AdminBookingSlot | undefined {
  return booked.find(b => utc(b.slot_time).getTime() + 60 * 60_000 > now)
}

/** The number of a source on its card: days since it was done, or an unlit «88» (never done,
 *  from scratch). It takes all the room the card leaves (container queries). */
function DaysNumber({ days, tone, className = '' }: { days: number | null; tone: PersonTone; className?: string }) {
  const text = days === null ? '' : String(days)
  const cells = Math.max(2, text.length)
  return (
    <span className={`st-num ${className}`} style={{ '--g': tone.ghost, color: tone.color, '--cells': cells } as CSSProperties}>
      <Digits value={text} cells={cells} className="st-fit" label={days === null ? 'ещё не делал' : `${days}`} />
    </span>
  )
}

/** New workout on one screen (TR02–TR06, CL02–CL04): who trains (the trainer only), what kind,
 *  and for strength what each participant starts from — their next plan is chosen already,
 *  «Показать все» opens the other plans, «Прошедшие» and «С нуля». Boxing and other are a text
 *  saved at once. «Начать» floats over the content. */
export default function LiveStart({ me, isTrainer, onStarted, onNoteSaved, onClose }: Props) {
  const people = useOtherPeople(isTrainer, me.id)
  const [meOn, setMeOn] = useState(true)
  const [client, setClient] = useState<number | null>(null)
  const clientTouched = useRef(false)
  const [booked, setBooked] = useState<AdminBookingSlot[]>([])
  const [picking, setPicking] = useState(false)
  const [kind, setKind] = useState<WorkoutKind>('strength')
  const [notes, setNotes] = useState('')
  const [starts, setStarts] = useState<Record<number, PersonStart>>({})
  const [dictionary, setDictionary] = useState<ExerciseDictionary | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const chosen = [...(meOn ? [me.id] : []), ...(client !== null ? [client] : [])]
  const many = chosen.length > 1
  const today = mskDate()
  const nameOf = (id: number) => (id === me.id ? 'Я' : people.find(p => p.id === id)?.first_name ?? '')
  const plansUrl = (id: number) => (id === me.id ? '/api/plans' : `/api/plans?user_id=${id}`)

  async function loadPlans(id: number): Promise<Plan[]> {
    return api.get<Plan[]>(plansUrl(id)).catch(() => [])
  }

  useEffect(() => {
    api.get<ExerciseDictionary>('/api/exercises').then(setDictionary).catch(() => {})
    if (!isTrainer) return
    const utcToday = new Date().toISOString().slice(0, 10)
    api.get<AdminBookingSlot[]>(`/api/admin/bookings?date=${utcToday}`)
      .then(list => {
        const todays = (Array.isArray(list) ? list : []).filter(b => mskDate(b.slot_time) === today && b.user_id !== me.id)
        setBooked(todays)
        const next = nearestBooked(todays)
        if (next && !clientTouched.current) setClient(next.user_id)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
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
        // The next plan is chosen already; without plans — «С нуля».
        setStarts(prev => ({ ...prev, [id]: { plans, past, source: plans[0] ? { plan_id: plans[0].id } : null, open: false } }))
      })
    }
  }, [chosen.join(',')])

  function update(id: number, change: (p: PersonStart) => PersonStart) {
    setStarts(prev => (prev[id] ? { ...prev, [id]: change(prev[id]) } : prev))
  }

  function choose(id: number, source: Source) {
    tg?.HapticFeedback?.selectionChanged()
    update(id, p => ({ ...p, source, open: false }))
  }

  /** After a plan was saved or deleted: the queue again; what was chosen stays unless it is gone. */
  async function reloadPlans(id: number) {
    const plans = await loadPlans(id)
    update(id, p => {
      const gone = p.source && 'plan_id' in p.source && !plans.some(x => x.id === (p.source as { plan_id: number }).plan_id)
      return { ...p, plans, source: gone ? (plans[0] ? { plan_id: plans[0].id } : null) : p.source }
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

  function toggleMe() {
    if (meOn && client === null) return  // somebody has to train
    setMeOn(on => !on)
  }

  function pickClient(id: number | null) {
    clientTouched.current = true
    setPicking(false)
    if (id === null && !meOn) setMeOn(true)
    setClient(id)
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
        setError('У кого-то из участников уже идёт незавершённая тренировка')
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

  // ── A participant's «С чего начать» ─────────────────────────────────

  function planDays(plan: Plan): number | null {
    return plan.last_done ? daysBetween(plan.last_done, today) : null
  }

  function saveAsPlan(id: number, s: WorkoutSession) {
    const exercises = s.exercises.map(e => e.exercise)
    setEditing({
      kind: 'new', userId: id, title: 'Сохранить как план',
      name: nameByGroups(exercises, dictionary) || sessionName(s), exercises,
    })
  }

  /** The chosen source, big: «следующий по очереди» when it is the head of the queue. */
  function chosenCard(id: number, person: PersonStart, tone: PersonTone) {
    const source = person.source
    const plans = person.plans ?? []
    const plan = source && 'plan_id' in source ? plans.find(p => p.id === source.plan_id) : undefined
    const past = source && 'session_id' in source ? person.past.find(s => s.id === source.session_id) : undefined
    const label = plan
      ? (plan.id === plans[0]?.id ? 'следующий по очереди' : 'план')
      : past ? 'как в прошлый раз' : plans.length === 0 ? 'планов пока нет' : 'без плана'
    const title = plan?.name ?? (past ? sessionName(past) : 'С нуля')
    const exercises = plan?.exercises ?? past?.exercises.map(e => e.exercise) ?? []
    const days = plan ? planDays(plan) : past ? daysBetween(mskDate(past.started_at), today) : null
    const caption = plan ? (days === null ? 'ещё не делал' : daysAgoCaption(days)) : past ? daysAgoCaption(days ?? 0) : ''
    const action = plan ? (
      <button type="button" className="t-lk" style={{ color: tone.color }} onClick={() => setEditing({ kind: 'edit', userId: id, plan })}>
        Изменить
      </button>
    ) : past ? (
      <button type="button" className="t-lk" style={{ color: tone.color }} onClick={() => saveAsPlan(id, past)}>
        Сохранить как план
      </button>
    ) : null
    // whose block it is: always when two train, and when the trainer logs only a client
    const who = many || id !== me.id ? `${nameOf(id)} · ` : ''
    const subtitle = plan || past ? exercisesCount(exercises.length) : 'выберу упражнения сам'
    return (
      <>
        <span className="t-l" style={{ color: tone.color }}>{who}{label}</span>
        <div
          className={`st-card t-c6 ${many ? 'st-card--short' : 'st-card--tall'}`}
          style={{ borderColor: tone.color }}
          aria-label={`Выбрано: ${title}`}
        >
          {many ? (
            <>
              <span className="st-tx">
                <span className="st-tx__top">
                  <span className="t-h1">{title}</span>
                  <span className="t-s">{subtitle}</span>
                </span>
                {action}
              </span>
              <span className="st-side">
                <DaysNumber days={days} tone={tone} />
                {caption && <span className="t-s" style={{ textAlign: 'right' }}>{caption}</span>}
              </span>
            </>
          ) : (
            <>
              <span className="st-tx">
                <span className="t-h1">{title}</span>
                <span className="st-exl">{plan || past ? exercises.join(' · ') : subtitle}</span>
              </span>
              <DaysNumber days={days} tone={tone} className="st-num--tall" />
              {(action || caption) && (
                <span className="st-foot">
                  {action ?? <span />}
                  {caption && <span className="t-s">{caption}</span>}
                </span>
              )}
            </>
          )}
        </div>
      </>
    )
  }

  function optionRow(id: number, plan: Plan) {
    const days = planDays(plan)
    return (
      <button key={plan.id} type="button" className="st-opt t-c6" onClick={() => choose(id, { plan_id: plan.id })}>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="t-bs" style={{ display: 'block' }}>{plan.name}</span>
          <span className="t-s" style={{ display: 'block' }}>{exercisesCount(plan.exercises.length)}</span>
        </span>
        <span className="t-s st-opt__cap">{days === null ? 'ещё не делал' : daysAgoCaption(days)}</span>
        <Digits value={days === null ? '' : String(days)} cells={2} className="st-rown" label={days === null ? 'ещё не делал' : String(days)} />
      </button>
    )
  }

  function newPlan(id: number) {
    setEditing({ kind: 'new', userId: id, title: 'Новый план', name: '', exercises: [] })
  }

  function personBlock(id: number) {
    const person = starts[id]
    const tone = toneOf(id === me.id)
    if (!person || person.plans === null) {
      return <div key={id} className="st-person"><p className="t-s">Загружаю…</p></div>
    }
    const source = person.source
    const others = person.plans.filter(p => !sameSource(source, { plan_id: p.id }))
    const past = person.past.filter(s => !sameSource(source, { session_id: s.id }))
    const hasMore = others.length > 0 || past.length > 0 || source !== null
    return (
      <div key={id} className="st-person" role="group" aria-label={`С чего начать: ${nameOf(id)}`}>
        {chosenCard(id, person, tone)}
        {person.open && (
          <div className="st-list">
            {others.map(plan => optionRow(id, plan))}
            <button type="button" className="t-lk" onClick={() => newPlan(id)}><PlusIcon size={14} />Новый план</button>
            {past.length > 0 && <span className="t-l" style={{ marginTop: 4 }}>Прошедшие</span>}
            {past.map(s => (
              <div key={s.id} className="st-past t-c4">
                <button type="button" className="st-past__pick" onClick={() => choose(id, { session_id: s.id })}>
                  <span className="n n24" style={{ minWidth: 70 }}>{dayMonth(mskDate(s.started_at))}</span>
                  <span className="t-bs" style={{ flex: 1, minWidth: 0 }}>{sessionName(s)}</span>
                </button>
                <button
                  type="button"
                  className="t-lk st-past__save"
                  aria-label={`Сохранить как план: ${dayMonth(mskDate(s.started_at))}`}
                  onClick={() => saveAsPlan(id, s)}
                >Сохранить как план</button>
              </div>
            ))}
            {source !== null && (
              <button type="button" className="st-opt t-c6" style={{ color: 'var(--hint)' }} onClick={() => choose(id, null)}>
                <span className="t-bs">С нуля — выберу упражнения сам</span>
              </button>
            )}
          </div>
        )}
        {hasMore ? (
          <button
            type="button"
            className="t-toggle"
            aria-expanded={person.open}
            onClick={() => update(id, p => ({ ...p, open: !p.open }))}
          ><ChevronIcon open={person.open} size={16} />{person.open ? 'Свернуть' : 'Показать все'}</button>
        ) : (
          <button type="button" className="t-toggle" style={{ color: 'var(--accent)' }} onClick={() => newPlan(id)}>
            <PlusIcon size={14} />Новый план
          </button>
        )}
      </div>
    )
  }

  const loading = chosen.some(id => !starts[id] || starts[id].plans === null)
  const clientName = client !== null ? nameOf(client) : ''
  let go: ReactNode
  if (kind === 'strength') {
    go = <button type="button" className="t-main" disabled={busy || loading} onClick={start}>{busy ? 'Начинаю…' : 'Начать'}</button>
  } else {
    go = (
      <button type="button" className="t-main" disabled={busy || !notes.trim()} onClick={saveNote}>
        {busy ? 'Сохраняю…' : kind === 'boxing' ? 'Сохранить бокс' : 'Сохранить'}
      </button>
    )
  }

  return (
    <div className="t-screen st">
      <div className="t-scroll">
        <header className="t-head">
          <h1 className="t-h1">Новая тренировка</h1>
          <button type="button" className="t-ib" aria-label="Закрыть" onClick={onClose}><CloseIcon /></button>
        </header>

        {isTrainer && (
          <section className="t-sec">
            <span className="t-l">Кто тренируется</span>
            <div className="st-who">
              <button
                type="button"
                className="st-slot t-c4"
                aria-pressed={meOn}
                style={meOn ? { background: 'var(--accent)', color: 'var(--on-accent)' } : undefined}
                onClick={toggleMe}
              >Я</button>
              {client !== null ? (
                <button
                  type="button"
                  className="st-slot t-c4"
                  aria-label={`Клиент: ${clientName} — выбрать другого`}
                  aria-haspopup="dialog"
                  style={{ background: 'var(--blue)', color: '#0A1A20' }}
                  onClick={() => setPicking(true)}
                >{clientName}<ChevronIcon open={false} /></button>
              ) : (
                <button
                  type="button"
                  className="st-slot t-c4"
                  aria-label="Добавить клиента"
                  aria-haspopup="dialog"
                  onClick={() => setPicking(true)}
                ><PlusIcon />клиент</button>
              )}
            </div>
          </section>
        )}

        <section className="t-sec">
          <span className="t-l">Что за тренировка</span>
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
        </section>

        {kind === 'strength' ? (
          <section className="t-sec st-from">
            <span className="t-l">С чего начать</span>
            {chosen.map(personBlock)}
          </section>
        ) : (
          <section className="t-sec st-from">
            <label className="t-l" htmlFor="note-workout-text">Что делали</label>
            <textarea
              id="note-workout-text"
              className="t-field st-note"
              placeholder={kind === 'boxing' ? 'Лапы, 6 раундов по 3 минуты…' : 'Йога 40 минут, бег 5 км…'}
              value={notes}
              maxLength={512}
              onChange={e => setNotes(e.target.value)}
            />
          </section>
        )}
      </div>

      <div className="t-go">
        {error && <p className="t-err" role="alert">{error}</p>}
        {go}
      </div>

      {picking && (
        <ClientSheet people={people} booked={booked} chosen={client} onPick={pickClient} onClose={() => setPicking(false)} />
      )}

      {editing && (
        <PlanEditor
          title={editing.kind === 'edit' ? 'Изменить план' : editing.title}
          name={editing.kind === 'edit' ? editing.plan.name : editing.name}
          exercises={editing.kind === 'edit' ? editing.plan.exercises : editing.exercises}
          owner={{ id: editing.userId, name: editing.userId === me.id ? null : nameOf(editing.userId) }}
          meId={me.id}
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
