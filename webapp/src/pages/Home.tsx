import { useEffect, useState } from 'react'
import { api, errorText } from '../api/client'
import type { LiveWorkout as Live, User } from '../api/types'
import BookingTab from '../components/booking/BookingTab'
import TrainTab from '../components/home/TrainTab'
import { BarbellIcon, BarsIcon, CalendarIcon, PersonIcon, ScalesIcon } from '../components/Icons'
import LiveStart from '../components/live/LiveStart'
import LiveWorkout from '../components/live/LiveWorkout'
import StatsView from '../components/stats/StatsView'
import TrainerTab from '../components/trainer/TrainerTab'
import WeightView from '../components/weight/WeightView'
import { tg } from '../lib/telegram'
import { outbox } from '../lib/outbox'

type Section = 'train' | 'stats' | 'body' | 'admin' | 'schedule'

/** The app: four tabs under the menu — «тренировка», «статистика», «вес» and «тренер» for the
 *  trainer or «запись» for a client — and the workout screens over them. */
export default function Home() {
  const [user, setUser] = useState<User | null>(null)
  const [error, setError] = useState('')
  const [section, setSection] = useState<Section>('train')
  // Workout in progress: kept on the server, this is only what the screen shows
  const [live, setLive] = useState<Live | null>(null)
  const [liveView, setLiveView] = useState<null | 'start' | 'live'>(null)
  // Bumped when the server's copy replaces the one the workout screen opened with
  const [liveCopy, setLiveCopy] = useState(0)
  // Bumped when workouts change: the tabs reload what they show
  const [version, setVersion] = useState(0)
  // «Записать клиента» / «Записаться на этот день» from the calendar
  const [bookDay, setBookDay] = useState<string | null>(null)
  // «Начать тренировку» from a client's card: that client is chosen on the start screen
  const [startClient, setStartClient] = useState<number | null>(null)

  /** Who opens the app; nothing works before it. Without a connection it says so, offers
   *  «Повторить» and tries again by itself when the phone is back online. */
  function loadMe() {
    setError('')
    api.get<User>('/api/auth/me')
      .then(me => { setUser(me); loadLive() })
      .catch(e => setError(errorText(e)))
  }

  useEffect(() => {
    loadMe()
    // sets recorded with no connection last time, if the app was closed before they went out
    void outbox.flush()
  }, [])

  useEffect(() => {
    if (user || !error) return
    window.addEventListener('online', loadMe)
    return () => window.removeEventListener('online', loadMe)
  }, [user, error])

  async function loadLive() {
    try {
      setLive(await api.get<Live | null>('/api/live'))
    } catch { /* the start button still works; the server answers 409 if one is running */ }
  }

  /** Opens at once with what the tab already has — waiting for the server made the tap feel
   *  dead on a phone. What the server has right now comes after and replaces the screen only
   *  when it differs (sets recorded or a workout started on another device). */
  async function openWorkout(client: number | null = null) {
    setStartClient(client)
    tg?.HapticFeedback?.impactOccurred('medium')
    setLiveView(live ? 'live' : 'start')
    const current = await api.get<Live | null>('/api/live').catch(() => undefined)
    if (current === undefined || JSON.stringify(current) === JSON.stringify(live)) return
    setLive(current)
    setLiveCopy(n => n + 1)
    setLiveView(current ? 'live' : 'start')
  }

  function closeWorkout() {
    setLiveView(null)
    loadLive()
  }

  function workoutSaved() {
    setLive(null)
    setLiveView(null)
    setVersion(v => v + 1)
  }

  /** «Удалить тренировку»: back to the start, as if it had never begun. */
  function workoutDeleted() {
    setLive(null)
    setLiveView(null)
  }

  function book(day: string) {
    setBookDay(day)
    setSection(user?.is_admin ? 'admin' : 'schedule')
  }

  const isTrainer = user?.is_admin ?? false

  return (
    <div className="page command-page">
      {!user && (error ? (
        <div className="home-off">
          <p className="t-err" role="alert">{error}</p>
          {outbox.state().size > 0 && (
            <p className="t-s">Подходы, записанные без связи, не пропали — уйдут, когда она появится.</p>
          )}
          <button type="button" className="t-main" onClick={loadMe}>Повторить</button>
        </div>
      ) : <p className="t-s">Загрузка…</p>)}

      {user && liveView === 'start' && (
        <LiveStart
          me={{ id: user.id, first_name: user.first_name }}
          isTrainer={user.is_admin}
          initialClient={startClient}
          onStarted={started => { setLive(started); setLiveView('live') }}
          onNoteSaved={workoutSaved}
          onClose={closeWorkout}
        />
      )}
      {user && liveView === 'live' && live && (
        <LiveWorkout
          key={liveCopy}
          initial={live}
          meId={user.id}
          onClose={closeWorkout}
          onFinished={workoutSaved}
          onDeleted={workoutDeleted}
        />
      )}

      {user && !liveView && section === 'train' && (
        <TrainTab user={user} live={live} version={version} onStart={() => openWorkout()} onBook={book} />
      )}
      {user && !liveView && section === 'stats' && <StatsView key={version} apiPrefix="/api" title="Статистика" />}
      {user && !liveView && section === 'body' && (
        <WeightView apiPrefix="/api" title="Вес" canAdd onChanged={() => setVersion(v => v + 1)} />
      )}
      {user && !liveView && section === 'admin' && isTrainer && <TrainerTab key={bookDay ?? ''} meId={user.id} bookDay={bookDay} onStartWith={id => openWorkout(id)} />}
      {user && !liveView && section === 'schedule' && !isTrainer && (
        <BookingTab key={bookDay ?? ''} trainerName={user.trainer_name ?? null} bookDay={bookDay} />
      )}

      {/* Icons only, the words are for screen readers */}
      <nav className="command-nav" aria-label="Разделы">
        {([
          { id: 'train', label: 'тренировка', Icon: BarbellIcon },
          { id: 'stats', label: 'статистика', Icon: BarsIcon },
          { id: 'body', label: 'вес', Icon: ScalesIcon },
          isTrainer
            ? { id: 'admin', label: 'тренер', Icon: PersonIcon }
            : { id: 'schedule', label: 'запись', Icon: CalendarIcon },
        ] satisfies { id: Section; label: string; Icon: typeof BarbellIcon }[]).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-current={section === id ? 'page' : undefined}
            onClick={() => { setBookDay(null); setSection(id) }}
          ><Icon size={28} /></button>
        ))}
      </nav>
    </div>
  )
}
