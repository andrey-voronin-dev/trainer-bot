import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { LiveWorkout, SessionsListResponse, WorkoutSession, WorkoutTemplate } from '../../api/types'
import { mskShortDate } from '../../lib/time'
import ParticipantChips, { toggleParticipant, useOtherPeople } from './Participants'

interface Props {
  me: { id: number; first_name: string }
  isTrainer: boolean
  /** «Старт» on a template: no source step, the template is the source. */
  presetTemplate?: WorkoutTemplate | null
  onStarted: (live: LiveWorkout) => void
  onClose: () => void
}

type Source = { session_id: number } | { template_id: number } | null

interface PersonSessions {
  userId: number
  name: string
  sessions: WorkoutSession[]
}

const LAST_SESSIONS = 5
const FETCHED = 10  // boxing and other note workouts are skipped: they have no exercises to repeat

/** Start of a workout: 1. who trains (other people only for the trainer), 2. what to
 *  start from — a previous workout, a template, or nothing. */
export default function LiveStart({ me, isTrainer, presetTemplate = null, onStarted, onClose }: Props) {
  const [step, setStep] = useState<'who' | 'source'>(isTrainer ? 'who' : 'source')
  const people = useOtherPeople(isTrainer, me.id)
  const [chosen, setChosen] = useState<number[]>([me.id])
  const [previous, setPrevious] = useState<PersonSessions[] | null>(null)
  const [templates, setTemplates] = useState<WorkoutTemplate[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const nameOf = (id: number) => (id === me.id ? 'Я' : people.find(p => p.id === id)?.first_name ?? `id ${id}`)

  const autoStarted = useRef(false)
  useEffect(() => {
    if (!isTrainer && presetTemplate && !autoStarted.current) {
      autoStarted.current = true  // effects run twice in development (StrictMode)
      start({ template_id: presetTemplate.id })
    }
  }, [])

  useEffect(() => {
    if (step !== 'source') return
    api.get<WorkoutTemplate[]>('/api/templates').then(setTemplates).catch(() => {})
    Promise.all(chosen.map(async id => {
      const url = id === me.id
        ? `/api/sessions?limit=${FETCHED}&offset=0`
        : `/api/admin/clients/${id}/sessions?limit=${FETCHED}&offset=0`
      const data = await api.get<SessionsListResponse>(url).catch(() => ({ sessions: [], has_more: false }))
      const strength = data.sessions.filter(s => (s.kind ?? 'strength') === 'strength')
      return { userId: id, name: nameOf(id), sessions: strength.slice(0, LAST_SESSIONS) }
    })).then(setPrevious)
  }, [step])

  async function start(source: Source) {
    setBusy(true)
    setError('')
    try {
      onStarted(await api.post<LiveWorkout>('/api/live', { participants: chosen, source }))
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

  function next() {
    if (presetTemplate) start({ template_id: presetTemplate.id })
    else setStep('source')
  }

  return (
    <div className="live live--start">
      <header className="live__top">
        <button
          type="button"
          className="live-icon-btn"
          aria-label="Назад"
          onClick={() => (step === 'source' && isTrainer && !presetTemplate ? setStep('who') : onClose())}
        >‹</button>
        <div className="live__title"><strong>Новая тренировка</strong></div>
      </header>

      {error && <p className="form-error" role="alert">{error}</p>}

      {step === 'who' && (
        <section className="live-start">
          <h2>Кто тренируется</h2>
          <ParticipantChips meId={me.id} people={people} chosen={chosen} onToggle={id => setChosen(prev => toggleParticipant(prev, id))} />
          <button type="button" className="btn btn-primary live-big" disabled={busy} onClick={next}>
            {presetTemplate ? `Начать «${presetTemplate.name}»` : 'Дальше'}
          </button>
        </section>
      )}

      {step === 'source' && presetTemplate && !isTrainer && (
        <p className="hint live-start">Начинаю «{presetTemplate.name}»…</p>
      )}

      {step === 'source' && !(presetTemplate && !isTrainer) && (
        <section className="live-start">
          <h2>С чего начать</h2>

          <h3 className="live-start__sub">Как в прошлый раз</h3>
          {previous === null && <p className="hint">Загружаю…</p>}
          {previous?.map(person => (
            <div key={person.userId}>
              {chosen.length > 1 && <p className="live-start__person">{person.name}</p>}
              {person.sessions.length === 0 && <p className="hint">Завершённых тренировок пока нет</p>}
              {person.sessions.map(s => (
                <button
                  key={s.id}
                  type="button"
                  className="live-source"
                  disabled={busy}
                  onClick={() => start({ session_id: s.id })}
                >
                  <span className="live-source__date">{mskShortDate(s.started_at)}</span>
                  <span className="live-source__name">
                    {s.notes || s.exercises.map(e => e.exercise).slice(0, 3).join(', ') || 'Тренировка'}
                  </span>
                  <em>{s.exercises.length} упр.</em>
                </button>
              ))}
            </div>
          ))}

          {templates.length > 0 && (
            <>
              <h3 className="live-start__sub">Шаблоны</h3>
              {templates.map(t => (
                <button key={t.id} type="button" className="live-source" disabled={busy} onClick={() => start({ template_id: t.id })}>
                  <span className="live-source__name">{t.name}</span>
                  <em>{t.exercises.length} упр.</em>
                </button>
              ))}
            </>
          )}

          <button type="button" className="btn btn-secondary live-big live-start__blank" disabled={busy} onClick={() => start(null)}>
            С нуля
          </button>
        </section>
      )}
    </div>
  )
}
