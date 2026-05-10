import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import ExerciseForm from '../components/ExerciseForm'
import type {
  AdminBookingSlot, AdminUser,
  AvailabilityResponse, Booking,
  BodyWeightEntry, ExerciseEntry, ExercisePR, ExerciseProgress,
  PeriodCompareResponse,
  SessionsListResponse, TemplateExercise, User, WeekStats, WorkoutSession, WorkoutTemplate,
} from '../api/types'
import Chart from '../components/Chart'
import ClientPortfolio from '../components/ClientPortfolio'
import SessionCard from '../components/SessionCard'
import { tg } from '../lib/telegram'

const INITIAL_LIMIT = 5
const LIMIT = 5

// Backend datetimes are UTC without 'Z'; appending 'Z' forces correct parsing.
function utc(s: string) { return new Date(s.endsWith('Z') || s.includes('+') ? s : s + 'Z') }


function sessionVolume(session?: WorkoutSession | null) {
  return session?.exercises.reduce((sum, e) => sum + e.sets * e.reps * e.weight_kg, 0) ?? 0
}

// ── Schedule helpers ────────────────────────────────────────────────────
function toDateStr(d: Date): string {
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function slotUtcStr(dateStr: string, hour: number): string {
  return `${dateStr}T${String(hour).padStart(2, '0')}:00:00`
}

const MSK = 'Europe/Moscow'

function formatSlotLocal(utcStr: string): string {
  const d = new Date(utcStr + 'Z')
  const msk = new Date(d.toLocaleString('sv-SE', { timeZone: MSK }))
  return `${String(msk.getHours()).padStart(2, '0')}:${String(msk.getMinutes()).padStart(2, '0')}`
}

function formatBookingFull(utcStr: string): string {
  const d = new Date(utcStr + 'Z')
  const msk = new Date(d.toLocaleString('sv-SE', { timeZone: MSK }))
  const dateStr = d.toLocaleDateString('ru-RU', { timeZone: MSK, weekday: 'short', month: 'short', day: 'numeric' })
  const timeStr = `${String(msk.getHours()).padStart(2, '0')}:${String(msk.getMinutes()).padStart(2, '0')}`
  return `${dateStr}, ${timeStr}`
}

const today = new Date()
const scheduleDays = Array.from({ length: 30 }, (_, i) => {
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i))
})

// ── Period comparison helpers ────────────────────────────────────────────
function localDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

type Period = { start: string; end: string; label: string }

function computePeriods(days: number): { p1: Period; p2: Period } {
  const now = new Date()
  const e1 = new Date(now)
  const s1 = new Date(now); s1.setDate(now.getDate() - (days - 1))
  const e2 = new Date(s1); e2.setDate(s1.getDate() - 1)
  const s2 = new Date(e2); s2.setDate(e2.getDate() - (days - 1))
  return {
    p1: { start: localDateStr(s1), end: localDateStr(e1), label: 'Сейчас' },
    p2: { start: localDateStr(s2), end: localDateStr(e2), label: 'До этого' },
  }
}

function daysLabel(n: number): string {
  if (n === 1) return '1 день'
  if (n >= 2 && n <= 4) return `${n} дня`
  return `${n} дней`
}

function fmtShort(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })
}

function deltaColor(diff: number): string {
  if (diff > 0) return 'var(--green)'
  if (diff < 0) return 'var(--accent)'
  return 'var(--hint)'
}

function weekDayLocalDate(weekStartIso: string, weekdayIdx: number): string {
  const d = new Date(weekStartIso + 'T00:00:00')
  d.setDate(d.getDate() + weekdayIdx)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// ── Component ───────────────────────────────────────────────────────────
export default function Home() {
  // Dashboard state
  const [user, setUser] = useState<User | null>(null)
  const [sessions, setSessions] = useState<SessionsListResponse['sessions']>([])
  const [hasMore, setHasMore] = useState(false)
  const [offset, setOffset] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [visibleCount, setVisibleCount] = useState(1)
  const [bwEntries, setBwEntries] = useState<BodyWeightEntry[]>([])
  const [weightInput, setWeightInput] = useState('')
  const [weightSaving, setWeightSaving] = useState(false)
  const [weightError, setWeightError] = useState('')
  const [prs, setPrs] = useState<ExercisePR[]>([])
  const [progress, setProgress] = useState<ExerciseProgress | null>(null)
  const [selectedEx, setSelectedEx] = useState('')
  const [favExercises, setFavExercises] = useState<Set<string>>(new Set())
  const [showAllExercises, setShowAllExercises] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [manualDurationMin, setManualDurationMin] = useState('')
  const [finishing, setFinishing] = useState(false)
  const [activeSection, setActiveSection] = useState('train')

  // Schedule state
  const [selectedDate, setSelectedDate] = useState<Date>(scheduleDays[0])
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null)
  const [myBookings, setMyBookings] = useState<Booking[]>([])
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [bookingSlot, setBookingSlot] = useState<string | null>(null)
  const [cancellingId, setCancellingId] = useState<number | null>(null)
  const [scheduleError, setScheduleError] = useState<string | null>(null)

  // Inline workout panel state
  const [workoutPanel, setWorkoutPanel] = useState<null | 'exercises'>(null)
  const [newNotes, setNewNotes] = useState('')
  const [newExercises, setNewExercises] = useState<ExerciseEntry[]>([])
  const [newError, setNewError] = useState('')

  // Admin state
  const [adminDate, setAdminDate] = useState<Date>(scheduleDays[0])
  const [adminSlots, setAdminSlots] = useState<AdminBookingSlot[]>([])
  const [monthlyBookings, setMonthlyBookings] = useState<AdminBookingSlot[]>([])
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([])
  const [adminMode, setAdminMode] = useState<'schedule' | 'clients'>('schedule')
  const [selectedClient, setSelectedClient] = useState<{ id: number; name: string } | null>(null)
  const [adminLoadingSlots, setAdminLoadingSlots] = useState(false)
  const [adminPickingSlot, setAdminPickingSlot] = useState<string | null>(null)
  const [adminSelectedUser, setAdminSelectedUser] = useState<number | ''>('')
  const [adminBookingLoading, setAdminBookingLoading] = useState(false)
  const [adminCancellingId, setAdminCancellingId] = useState<number | null>(null)
  const [adminError, setAdminError] = useState<string | null>(null)

  // Period comparison state
  const [days, setDays] = useState(7)
  const [compareResult, setCompareResult] = useState<PeriodCompareResponse | null>(null)
  const [compareLoading, setCompareLoading] = useState(false)

  // Week stats state
  const [weekStats, setWeekStats] = useState<WeekStats | null>(null)
  const [weekOffset, setWeekOffset] = useState(0)
  const [weekLoading, setWeekLoading] = useState(false)
  const [selectedBarDay, setSelectedBarDay] = useState<number | null>(null)

  // Template state
  const [templates, setTemplates] = useState<WorkoutTemplate[]>([])
  const [templatePanel, setTemplatePanel] = useState(false)
  const [templateStep, setTemplateStep] = useState<'name' | 'exercises'>('name')
  const [newTemplateName, setNewTemplateName] = useState('')
  const [newTemplateExercises, setNewTemplateExercises] = useState<Omit<TemplateExercise, 'id'>[]>([])
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<WorkoutTemplate | null>(null)

  // ── Effects ─────────────────────────────────────────────────────────
  const loadWeekStats = async (offset: number) => {
    setWeekLoading(true)
    try {
      const ws = await api.get<WeekStats>(`/api/stats/week?week_offset=${offset}&tz_offset=180`)
      setWeekStats(ws)
    } catch {
      // keep old data on error
    } finally {
      setWeekLoading(false)
    }
  }

  useEffect(() => {
    async function loadDashboard() {
      const [u, s, bw, p, ws] = await Promise.allSettled([
        api.get<User>('/api/auth/me'),
        api.get<SessionsListResponse>(`/api/sessions?limit=${INITIAL_LIMIT}&offset=0`),
        api.get<BodyWeightEntry[]>('/api/bodyweight?limit=60'),
        api.get<ExercisePR[]>('/api/stats/prs'),
        api.get<WeekStats>(`/api/stats/week?week_offset=0&tz_offset=180`),
      ])
      if (u.status === 'fulfilled') {
        setUser(u.value)
        setFavExercises(new Set(u.value.favorite_exercises))
        if (u.value.is_admin) {
          loadAdminUsers()
          loadAdminSlots(adminDate)
          loadMonthlyBookings()
        }
      }
      if (s.status === 'fulfilled') {
        setSessions(s.value.sessions)
        setHasMore(s.value.has_more)
        setOffset(INITIAL_LIMIT)
      }
      if (bw.status === 'fulfilled') setBwEntries(bw.value)
      if (p.status === 'fulfilled') setPrs(p.value)
      if (ws.status === 'fulfilled') setWeekStats(ws.value)
      const failed = [u, s, bw, p, ws].find(r => r.status === 'rejected')
      if (failed?.status === 'rejected') {
        setError(failed.reason instanceof Error ? failed.reason.message : 'API unavailable')
      }
      setLoading(false)
    }
    loadDashboard()
    loadMyBookings()
    loadTemplates()
  }, [])



  useEffect(() => { loadAvailability(selectedDate) }, [selectedDate])
  useEffect(() => {
    if (user?.is_admin) {
      loadAdminSlots(adminDate)
      loadAvailability(adminDate)
    }
  }, [adminDate])

  useEffect(() => {
    if (selectedBarDay === null || !weekStats) {
      setBarDaySessions(null)
      return
    }
    const dateStr = weekDayLocalDate(weekStats.week_start_iso, selectedBarDay)
    setBarDayLoading(true)
    api.get<SessionsListResponse>(`/api/sessions?date=${dateStr}&tz_offset=180`)
      .then(data => setBarDaySessions(data.sessions))
      .catch(() => setBarDaySessions([]))
      .finally(() => setBarDayLoading(false))
  }, [selectedBarDay, weekStats])

  // ── Dashboard logic ──────────────────────────────────────────────────

  const [barDaySessions, setBarDaySessions] = useState<WorkoutSession[] | null>(null)
  const [barDayLoading, setBarDayLoading] = useState(false)

  const totalVolume = Math.round(
    sessions.filter(s => s.finished_at).reduce((sum, s) => sum + sessionVolume(s), 0)
  )

  async function refreshFirstPage() {
    const data = await api.get<SessionsListResponse>(`/api/sessions?limit=${INITIAL_LIMIT}&offset=0`)
    setSessions(data.sessions)
    setHasMore(data.has_more)
    setOffset(INITIAL_LIMIT)
    setVisibleCount(1)
    loadWeekStats(weekOffset)
  }

  async function loadMore() {
    setLoadingMore(true)
    try {
      const data = await api.get<SessionsListResponse>(`/api/sessions?limit=${LIMIT}&offset=${offset}`)
      setSessions(prev => [...prev, ...data.sessions])
      setHasMore(data.has_more)
      setOffset(o => o + LIMIT)
    } finally {
      setLoadingMore(false)
    }
  }

  async function loadMoreVisible() {
    const next = visibleCount + LIMIT
    setVisibleCount(next)
    if (next >= sessions.length && hasMore) {
      await loadMore()
    }
  }

  async function logWeight() {
    const kg = parseFloat(weightInput)
    if (isNaN(kg) || kg <= 0) { setWeightError('Введи корректный вес'); return }
    setWeightError('')
    setWeightSaving(true)
    try {
      const entry = await api.post<BodyWeightEntry>('/api/bodyweight', { weight_kg: kg })
      setBwEntries(prev => [...prev, entry])
      setWeightInput('')
      tg?.HapticFeedback?.notificationOccurred('success')
    } catch (e) {
      setWeightError(e instanceof Error ? e.message : 'Error')
    } finally {
      setWeightSaving(false)
    }
  }

  async function deleteWeight(id: number) {
    await api.delete(`/api/bodyweight/${id}`)
    setBwEntries(prev => prev.filter(e => e.id !== id))
  }

  async function loadTemplates() {
    try {
      const data = await api.get<WorkoutTemplate[]>('/api/templates')
      setTemplates(data)
    } catch { /* non-critical */ }
  }

  function openEditTemplate(t: WorkoutTemplate) {
    setEditingTemplate(t)
    setNewTemplateName(t.name)
    setNewTemplateExercises(t.exercises.map(({ name, sets, reps, weight_kg, order }) => ({ name, sets, reps, weight_kg, order })))
    setTemplateStep('exercises')
    setTemplatePanel(true)
  }

  async function saveTemplate() {
    if (!newTemplateName.trim() || newTemplateExercises.length === 0) return
    setSavingTemplate(true)
    try {
      let t: WorkoutTemplate
      if (editingTemplate) {
        t = await api.put<WorkoutTemplate>(`/api/templates/${editingTemplate.id}`, {
          name: newTemplateName.trim(),
          exercises: newTemplateExercises,
        })
        setTemplates(prev => prev.map(tmpl => tmpl.id === t.id ? t : tmpl))
      } else {
        t = await api.post<WorkoutTemplate>('/api/templates', {
          name: newTemplateName.trim(),
          exercises: newTemplateExercises,
        })
        setTemplates(prev => [t, ...prev])
      }
      setTemplatePanel(false)
      setEditingTemplate(null)
      setNewTemplateName('')
      setNewTemplateExercises([])
      setTemplateStep('name')
      tg?.HapticFeedback?.notificationOccurred('success')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setSavingTemplate(false)
    }
  }

  async function deleteTemplateById(id: number) {
    await api.delete(`/api/templates/${id}`)
    setTemplates(prev => prev.filter(t => t.id !== id))
  }

  function startFromTemplate(template: WorkoutTemplate) {
    setNewNotes(template.name)
    setNewExercises(template.exercises.map((ex, i) => ({
      id: -(i + 1),
      session_id: 0,
      name: ex.name,
      sets: ex.sets,
      reps: ex.reps,
      weight_kg: ex.weight_kg,
      order: ex.order,
    })))
    setNewError('')
    setManualDurationMin('')
    setWorkoutPanel('exercises')
    tg?.HapticFeedback?.impactOccurred('medium')
  }

  async function loadCompare() {
    setCompareLoading(true)
    const { p1, p2 } = computePeriods(days)
    try {
      const data = await api.get<PeriodCompareResponse>(
        `/api/stats/compare?p1_start=${p1.start}&p1_end=${p1.end}&p2_start=${p2.start}&p2_end=${p2.end}`
      )
      setCompareResult(data)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setCompareLoading(false)
    }
  }

  async function loadMonthlyBookings() {
    try {
      const start = toDateStr(scheduleDays[0])
      const end = toDateStr(scheduleDays[scheduleDays.length - 1])
      const data = await api.get<AdminBookingSlot[]>(`/api/admin/bookings/monthly?start=${start}&end=${end}`)
      setMonthlyBookings(data)
    } catch { /* 403 for non-admin — silent */ }
  }

  async function loadAdminUsers() {
    try {
      const data = await api.get<AdminUser[]>('/api/admin/users')
      setAdminUsers(data)
    } catch { /* 403 for non-admin — silent */ }
  }

  async function loadAdminSlots(date: Date) {
    setAdminLoadingSlots(true)
    setAdminError(null)
    try {
      const data = await api.get<AdminBookingSlot[]>(`/api/admin/bookings?date=${toDateStr(date)}`)
      setAdminSlots(data)
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setAdminLoadingSlots(false)
    }
  }

  async function adminBook(utcStr: string) {
    if (adminSelectedUser === '') return
    setAdminBookingLoading(true)
    setAdminError(null)
    try {
      await api.post('/api/admin/bookings', { user_id: adminSelectedUser, slot_time: utcStr + 'Z' })
      setAdminPickingSlot(null)
      setAdminSelectedUser('')
      await loadAdminSlots(adminDate)
      await loadMonthlyBookings()
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setAdminBookingLoading(false)
    }
  }

  async function adminCancel(bookingId: number) {
    setAdminCancellingId(bookingId)
    setAdminError(null)
    try {
      await api.delete(`/api/admin/bookings/${bookingId}`)
      await loadAdminSlots(adminDate)
      await loadMonthlyBookings()
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Ошибка')
    } finally {
      setAdminCancellingId(null)
    }
  }

  async function loadProgress(name: string) {
    setSelectedEx(name)
    const data = await api.get<ExerciseProgress>(`/api/stats/exercise/${encodeURIComponent(name)}`)
    setProgress(data)
  }

  function toggleFav(name: string) {
    setFavExercises(prev => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      api.put('/api/favorites', { exercises: [...next] }).catch(() => {})
      return next
    })
  }

  // ── Schedule logic ───────────────────────────────────────────────────
  async function loadMyBookings() {
    try {
      const data = await api.get<Booking[]>('/api/bookings/my')
      setMyBookings(data)
    } catch { /* non-critical */ }
  }

  async function loadAvailability(date: Date) {
    setLoadingSlots(true)
    setScheduleError(null)
    try {
      const data = await api.get<AvailabilityResponse>(`/api/bookings/availability?date=${toDateStr(date)}`)
      setAvailability(data)
    } catch (e: unknown) {
      setScheduleError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoadingSlots(false)
    }
  }

  async function handleBook(utcStr: string) {
    setBookingSlot(utcStr)
    setScheduleError(null)
    try {
      const booking = await api.post<Booking>('/api/bookings', { slot_time: utcStr + 'Z' })
      setMyBookings(prev => [...prev, booking])
      await loadAvailability(selectedDate)
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Error'
      setScheduleError(msg.includes('409') ? 'This slot was just taken. Pick another time.' : msg)
      if (msg.includes('409')) await loadAvailability(selectedDate)
    } finally {
      setBookingSlot(null)
    }
  }

  async function handleCancelSlot(bookingId: number) {
    setCancellingId(bookingId)
    setScheduleError(null)
    try {
      await api.delete(`/api/bookings/${bookingId}`)
      setMyBookings(prev => prev.filter(b => b.id !== bookingId))
      await loadAvailability(selectedDate)
    } catch (e: unknown) {
      setScheduleError(e instanceof Error ? e.message : 'Error')
    } finally {
      setCancellingId(null)
    }
  }

  const slots = availability
    ? Array.from(
        { length: availability.working_hours_end - availability.working_hours_start },
        (_, i) => {
          const hour = availability.working_hours_start + i
          const utcStr = slotUtcStr(availability.date, hour)
          const isTaken = availability.booked_slots.includes(utcStr)
          const myBooking = myBookings.find(b => b.slot_time.startsWith(utcStr.slice(0, 16))) ?? null
          return { utcStr, isTaken, myBooking }
        }
      )
    : []

  const bookingsByDate = useMemo(() => {
    const map = new Map<string, AdminBookingSlot[]>()
    monthlyBookings.forEach(b => {
      const key = b.slot_time.slice(0, 10)
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(b)
    })
    return map
  }, [monthlyBookings])

  const nextBooking = useMemo(() => {
    const now = Date.now()
    return myBookings
      .filter(b => new Date(b.slot_time + 'Z').getTime() > now)
      .sort((a, b) => utc(a.slot_time).getTime() - utc(b.slot_time).getTime())[0] ?? null
  }, [myBookings])

  // ── Inline workout panel ─────────────────────────────────────────────
  function openNewWorkout() {
    setNewNotes('')
    setNewExercises([])
    setNewError('')
    setManualDurationMin('')
    setWorkoutPanel('exercises')
  }

  function closeWorkoutPanel() {
    setWorkoutPanel(null)
  }

  async function addExerciseToNew(data: { name: string; sets: number; reps: number; weight_kg: number }) {
    setNewExercises(prev => [...prev, {
      id: -(prev.length + 1),
      session_id: 0,
      name: data.name,
      sets: data.sets,
      reps: data.reps,
      weight_kg: data.weight_kg,
      order: prev.length,
    }])
  }

  async function finishNewWorkout() {
    setFinishing(true)
    setNewError('')
    try {
      const s = await api.post<WorkoutSession>('/api/sessions', { notes: newNotes || null })
      for (let i = 0; i < newExercises.length; i++) {
        const ex = newExercises[i]
        await api.post(`/api/sessions/${s.id}/exercises`, {
          name: ex.name, sets: ex.sets, reps: ex.reps, weight_kg: ex.weight_kg, order: i,
        })
      }
      const dur = parseInt(manualDurationMin, 10)
      if (!isNaN(dur) && dur > 0) {
        await api.patch(`/api/sessions/${s.id}`, { duration_min: dur })
      }
      await api.post(`/api/sessions/${s.id}/finish`, {})
      tg?.HapticFeedback?.notificationOccurred('success')
      await refreshFirstPage()
      setWeekOffset(0)
      await loadWeekStats(0)
      setWorkoutPanel(null)
      setNewExercises([])
      setNewNotes('')
      setManualDurationMin('')
    } catch (e) {
      setNewError(e instanceof Error ? e.message : 'Error')
    } finally {
      setFinishing(false)
    }
  }

  // ── Derived chart data ───────────────────────────────────────────────
  if (loading) return (
    <div className="screen-state"><p className="hint">Загрузка...</p></div>
  )

  const currentWeight = bwEntries[bwEntries.length - 1]

  const WEEKDAY_LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
  const nowMsk = new Date(new Date().toLocaleString('sv-SE', { timeZone: MSK }))
  const todayWeekday = (nowMsk.getDay() + 6) % 7  // 0=Пн, Moscow time
  const maxDuration = weekStats
    ? Math.max(...weekStats.days.map(d => d.duration_min), 1)
    : 1

  const weekLabel = (() => {
    if (!weekStats) return ''
    if (weekOffset === 0) return 'Эта неделя'
    if (weekOffset === -1) return 'Прошлая неделя'
    const mon = new Date(weekStats.week_start_iso + 'T00:00:00')
    const sun = new Date(mon); sun.setDate(sun.getDate() + 6)
    const fmt = (d: Date) => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '')
    return `${fmt(mon)} – ${fmt(sun)}`
  })()

  const bwChart = bwEntries.map(e => ({
    date: utc(e.logged_at).toLocaleDateString('ru-RU', { timeZone: MSK, month: 'short', day: 'numeric' }),
    weight: e.weight_kg,
  }))
  const progressChart = (progress?.data ?? []).map(p => ({
    date: utc(p.date).toLocaleDateString('ru-RU', { timeZone: MSK, month: 'short', day: 'numeric' }),
    weight: p.max_weight,
  }))

  return (
    <div className="page command-page">
      {workoutPanel && (
        <div className="workout-panel">
          <div className="workout-panel__header">
            <button className="btn btn-ghost btn-sm" style={{ width: 'auto' }} onClick={closeWorkoutPanel}>
              ← Назад
            </button>
            <h2>Новая тренировка</h2>
          </div>

          <>
            <div className="form-group">
              <label className="form-label">Заметка (необязательно)</label>
              <input
                className="form-input"
                value={newNotes}
                onChange={e => setNewNotes(e.target.value)}
                placeholder="День ног, грудь…"
                autoComplete="off"
              />
            </div>
            {newExercises.length > 0 && (
              <div className="mb-16">
                {newExercises.map((ex, i) => (
                  <div key={ex.id} className="card" style={{ padding: '10px 14px' }}>
                    <div className="flex-between">
                      <div>
                        <strong>{ex.name}</strong>
                        <span className="hint" style={{ marginLeft: 8, fontSize: 13 }}>
                          {ex.sets}×{ex.reps} @ {ex.weight_kg} кг
                        </span>
                      </div>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ width: 'auto', padding: '2px 8px' }}
                        onClick={() => setNewExercises(prev => prev.filter((_, j) => j !== i))}
                      >✕</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <ExerciseForm onAdd={addExerciseToNew} />
            {newError && <p className="form-error">{newError}</p>}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16 }}>
              <span style={{ fontSize: 14, color: 'var(--hint)', flexShrink: 0 }}>Длительность</span>
              <input
                className="form-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={1440}
                placeholder="мин"
                value={manualDurationMin}
                onChange={e => setManualDurationMin(e.target.value)}
                style={{ width: 80, textAlign: 'center' }}
              />
              <span className="hint" style={{ fontSize: 14 }}>мин</span>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={finishNewWorkout} disabled={finishing}>
                {finishing ? 'Сохраняю…' : 'Сохранить'}
              </button>
            </div>
          </>
        </div>
      )}

      {templatePanel && (
        <div className="workout-panel">
          <div className="workout-panel__header">
            <button className="btn btn-ghost btn-sm" style={{ width: 'auto' }} onClick={() => { setTemplatePanel(false); setNewTemplateName(''); setNewTemplateExercises([]); setTemplateStep('name') }}>
              ← Назад
            </button>
            <h2>{editingTemplate ? 'Редактировать шаблон' : 'Новый шаблон'}</h2>
          </div>
          {templateStep === 'name' ? (
            <>
              <div className="form-group">
                <label className="form-label">Название шаблона</label>
                <input
                  className="form-input"
                  value={newTemplateName}
                  onChange={e => setNewTemplateName(e.target.value)}
                  placeholder="День ног, грудь…"
                  autoComplete="off"
                />
              </div>
              <button className="btn btn-primary" onClick={() => setTemplateStep('exercises')} disabled={!newTemplateName.trim()}>
                Продолжить
              </button>
            </>
          ) : (
            <div className="card" style={{ padding: '16px' }}>
              <div className="form-group">
                <label className="form-label">Название шаблона</label>
                <input
                  className="form-input"
                  value={newTemplateName}
                  onChange={e => setNewTemplateName(e.target.value)}
                  placeholder="День ног, грудь…"
                  autoComplete="off"
                />
              </div>
              {newTemplateExercises.map((ex, i) => (
                <div key={i} style={{ background: 'var(--bg-input)', borderRadius: 10, padding: '12px 14px', marginTop: 12 }}>
                  <div className="flex-between" style={{ marginBottom: 6, gap: 8 }}>
                    <div style={{ flex: 1 }}>
                      <label className="form-label">Упражнение</label>
                      <input
                        className="form-input"
                        style={{ fontWeight: 600, fontSize: 14 }}
                        value={ex.name}
                        onChange={e => setNewTemplateExercises(prev =>
                          prev.map((item, j) => j === i ? { ...item, name: e.target.value } : item)
                        )}
                      />
                    </div>
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ width: 'auto', padding: '2px 8px', flexShrink: 0, alignSelf: 'flex-end', marginBottom: 2 }}
                      onClick={() => setNewTemplateExercises(prev => prev.filter((_, j) => j !== i))}
                    >✕</button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                    {(['sets', 'reps', 'weight_kg'] as const).map(field => (
                      <div key={field}>
                        <label className="form-label">
                          {field === 'sets' ? 'Подходы' : field === 'reps' ? 'Повт.' : 'кг'}
                        </label>
                        <input
                          type="number"
                          className="form-input"
                          style={{ padding: '4px 8px', fontSize: 13 }}
                          value={ex[field]}
                          min={field === 'weight_kg' ? 0 : 1}
                          step={field === 'weight_kg' ? 0.5 : 1}
                          onChange={e => setNewTemplateExercises(prev =>
                            prev.map((item, j) => j === i ? { ...item, [field]: +e.target.value } : item)
                          )}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginTop: 12 }}>
                <ExerciseForm compact onAdd={async (data) => {
                  setNewTemplateExercises(prev => [...prev, { ...data, order: prev.length }])
                }} />
              </div>
              {newTemplateExercises.length > 0 && (
                <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={saveTemplate} disabled={!newTemplateName.trim() || savingTemplate}>
                  {savingTemplate ? 'Сохраняю…' : 'Сохранить шаблон'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="app-alert">
          <strong>API недоступен</strong>
          <span>{error}</span>
        </div>
      )}

      {/* ── Train tab ───────────────────────────────────────────────── */}
      {activeSection === 'train' && (
        <section className="command-shell">
            <div className="command-topline">
              <div>
                <span className="command-kicker">Центр управления</span>
                <h1>{`Готов, ${user?.first_name ?? 'Атлет'}`}</h1>
              </div>
            </div>

            <div style={{ position: 'relative', zIndex: 1, marginTop: 8 }}>
              <div className="flex-between" style={{ marginBottom: 6 }}>
                <div>
                  <span className="hint" style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>За неделю</span>
                  <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>
                    {weekStats?.total_sessions_week ?? '—'}<span style={{ fontSize: 13, fontWeight: 600, color: 'var(--hint)', marginLeft: 4 }}>трен.</span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--hint)', marginRight: 2 }}>{weekLabel}</span>
                  <button
                    onClick={() => { const next = weekOffset - 1; setWeekOffset(next); setSelectedBarDay(null); loadWeekStats(next) }}
                    disabled={weekLoading}
                    style={{ background: 'var(--bg-input)', border: 'none', borderRadius: 6, color: weekLoading ? 'var(--hint)' : 'var(--fg)', width: 28, height: 28, cursor: 'pointer', fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >‹</button>
                  <button
                    onClick={() => { const next = weekOffset + 1; setWeekOffset(next); setSelectedBarDay(null); loadWeekStats(next) }}
                    disabled={weekOffset >= 0 || weekLoading}
                    style={{ background: 'var(--bg-input)', border: 'none', borderRadius: 6, color: weekOffset >= 0 || weekLoading ? 'var(--hint)' : 'var(--fg)', width: 28, height: 28, cursor: weekOffset >= 0 ? 'default' : 'pointer', fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >›</button>
                </div>
              </div>

              <div className="week-chart">
                {WEEKDAY_LABELS.map((label, i) => {
                  const day = weekStats?.days[i]
                  const dur = day?.duration_min ?? 0
                  const hasSession = (day?.sessions_count ?? 0) > 0
                  const isToday = weekOffset === 0 && i === todayWeekday
                  const heightPct = hasSession
                    ? (dur > 0 ? Math.max(4, Math.round(dur / maxDuration * 100)) : 4)
                    : (isToday ? 5 : 0)
                  const isSelected = selectedBarDay === i
                  return (
                    <div
                      key={i}
                      className="week-bar-col"
                      onClick={() => setSelectedBarDay(prev => prev === i ? null : i)}
                      style={{ cursor: 'pointer', opacity: selectedBarDay !== null && !isSelected ? 0.4 : 1, transition: 'opacity 0.15s' }}
                    >
                      <div className="week-bar-track">
                        <div
                          className={`week-bar-fill${hasSession ? ' week-bar-fill--active' : isToday ? ' week-bar-fill--today-empty' : ''}`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                      <span
                        className={`week-bar-label${isToday ? ' week-bar-label--today' : ''}`}
                        style={isSelected ? { color: 'var(--accent)', fontWeight: 700 } : undefined}
                      >
                        {label}
                      </span>
                    </div>
                  )
                })}
              </div>

              <div className="divider" style={{ margin: '10px 0 8px' }} />

              <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
                <span>
                  <span style={{ color: 'var(--hint)' }}>Объём </span>
                  <strong style={{ color: 'var(--green)' }}>{weekStats ? weekStats.total_volume_week.toLocaleString('ru-RU') : '—'} кг</strong>
                </span>
                <span>
                  <span style={{ color: 'var(--hint)' }}>Тренировки </span>
                  <strong style={{ color: 'var(--accent)' }}>{weekStats?.total_sessions_week ?? '—'}</strong>
                </span>
              </div>

              {selectedBarDay !== null && weekStats && (() => {
                const dateDisplay = new Date(weekDayLocalDate(weekStats.week_start_iso, selectedBarDay) + 'T00:00:00')
                  .toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })
                return (
                  <div style={{ marginTop: 12, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                    <div className="flex-between" style={{ marginBottom: 10 }}>
                      <span style={{ fontSize: 13, fontWeight: 600, textTransform: 'capitalize' }}>{dateDisplay}</span>
                      <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '2px 8px' }} onClick={() => setSelectedBarDay(null)}>✕</button>
                    </div>
                    {barDayLoading ? (
                      <p className="hint" style={{ fontSize: 13, margin: '4px 0' }}>Загружаю…</p>
                    ) : !barDaySessions || barDaySessions.length === 0 ? (
                      <p className="hint" style={{ fontSize: 13, margin: '4px 0' }}>Тренировок нет</p>
                    ) : (
                      barDaySessions.map(s => (
                        <SessionCard
                          key={s.id}
                          session={s}
                          onDeleted={() => { setSessions(prev => prev.filter(x => x.id !== s.id)); setBarDaySessions(prev => prev ? prev.filter(x => x.id !== s.id) : null); loadWeekStats(weekOffset) }}
                          onUpdated={updated => { setSessions(prev => prev.map(x => x.id === updated.id ? updated : x)); setBarDaySessions(prev => prev ? prev.map(x => x.id === updated.id ? updated : x) : null); loadWeekStats(weekOffset) }}
                        />
                      ))
                    )}
                  </div>
                )
              })()}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
              {currentWeight && (
                <div className="idle-stat">
                  <span>Вес</span>
                  <strong>{currentWeight.weight_kg}<em> кг</em></strong>
                </div>
              )}
              {sessions[0]?.finished_at && (
                <div className="idle-stat">
                  <span>Последняя</span>
                  <strong style={{ fontSize: 12, lineHeight: 1.3 }}>
                    {sessions[0].notes || 'Тренировка'}
                    <em> · {Math.round(sessionVolume(sessions[0])).toLocaleString()} кг</em>
                  </strong>
                </div>
              )}
            </div>

            {nextBooking && (
              <div className="idle-stat" style={{ marginTop: 8 }}>
                <span>Следующая запись</span>
                <strong style={{ fontSize: 13 }}>{formatBookingFull(nextBooking.slot_time)}</strong>
              </div>
            )}

            <div className="section-heading" style={{ marginTop: 14 }}>
              <h2>Мои шаблоны</h2>
              <button
                className="btn btn-ghost btn-sm"
                style={{ width: 'auto', padding: '4px 12px' }}
                onClick={() => { setEditingTemplate(null); setNewTemplateName(''); setNewTemplateExercises([]); setTemplateStep('name'); setTemplatePanel(true) }}
              >+ Создать</button>
            </div>
            {templates.length === 0 ? (
              <div className="empty-panel" style={{ padding: '16px' }}>
                <p style={{ margin: 0 }}>Шаблонов пока нет. Создай первый!</p>
              </div>
            ) : (
              templates.map(t => (
                <div key={t.id} className="card" style={{ padding: '12px 14px', marginBottom: 8 }}>
                  <div className="flex-between">
                    <div>
                      <strong>{t.name}</strong>
                      <span className="hint" style={{ marginLeft: 8, fontSize: 12 }}>{t.exercises.length} упр.</span>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button className="btn btn-primary btn-sm" style={{ width: 'auto', padding: '4px 12px' }} onClick={() => startFromTemplate(t)}>Старт</button>
                      <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '4px 10px' }} onClick={() => openEditTemplate(t)}>✏</button>
                      <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '4px 10px' }} onClick={() => deleteTemplateById(t.id)}>✕</button>
                    </div>
                  </div>
                </div>
              ))
            )}
            <button onClick={openNewWorkout} className="btn btn-primary" style={{ marginTop: 12 }}>
              + Новая тренировка
            </button>
          </section>
      )}

      {/* ── Stats tab ───────────────────────────────────────────────── */}
      {activeSection === 'stats' && (
        <section className="content-section">
          <div className="section-heading">
            <h2>Последние тренировки</h2>
            <span>{totalVolume.toLocaleString()} кг</span>
          </div>
          {sessions.length === 0 ? (
            <div className="empty-panel">
              <strong>Тренировок пока нет</strong>
              <p>Начни первую тренировку и центр управления оживёт.</p>
            </div>
          ) : (
            <>
              {sessions.slice(0, visibleCount).map(s => (
                <SessionCard
                  key={s.id}
                  session={s}
                  onDeleted={() => { setSessions(prev => prev.filter(x => x.id !== s.id)); loadWeekStats(weekOffset) }}
                  onUpdated={updated => { setSessions(prev => prev.map(x => x.id === updated.id ? updated : x)); loadWeekStats(weekOffset) }}
                />
              ))}
              <div style={{ display: 'flex', gap: 8 }}>
                {(visibleCount < sessions.length || hasMore) && (
                  <button className="btn btn-ghost btn-sm mt-8" style={{ flex: 1 }} onClick={loadMoreVisible} disabled={loadingMore}>
                    {loadingMore ? 'Загружаю...' : 'Загрузить ещё'}
                  </button>
                )}
                {visibleCount > 1 && (
                  <button className="btn btn-ghost btn-sm mt-8" style={{ flex: 1 }} onClick={() => setVisibleCount(1)}>
                    Свернуть
                  </button>
                )}
              </div>
            </>
          )}

          <div className="section-heading" style={{ marginTop: 20 }}>
            <h2>Статистика</h2>
            <span>{prs.length} РМ</span>
          </div>
          {prs.length === 0 ? (
            <div className="empty-panel">
              <strong>Статистики пока нет</strong>
              <p>Завершите тренировку для разблокировки графиков прогресса.</p>
            </div>
          ) : (() => {
            const hasFavs = favExercises.size > 0
            const visiblePrs = hasFavs && !showAllExercises
              ? prs.filter(pr => favExercises.has(pr.name))
              : prs
            const hiddenCount = prs.length - visiblePrs.length
            return (
              <>
                <div className="pr-list">
                  {visiblePrs.map(pr => (
                    <button
                      key={pr.name}
                      className={`pr-row ${selectedEx === pr.name ? 'is-selected' : ''}`}
                      onClick={() => loadProgress(pr.name)}
                    >
                      <span>{pr.name}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong>{pr.max_weight} kg</strong>
                        <span
                          role="button"
                          style={{ fontSize: 16, lineHeight: 1, color: favExercises.has(pr.name) ? 'var(--accent)' : 'var(--hint)', cursor: 'pointer' }}
                          onClick={e => { e.stopPropagation(); toggleFav(pr.name) }}
                        >
                          {favExercises.has(pr.name) ? '★' : '☆'}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
                {hasFavs && (
                  <button className="btn btn-ghost btn-sm mt-8" style={{ fontSize: 12 }} onClick={() => setShowAllExercises(v => !v)}>
                    {showAllExercises ? 'Скрыть лишние' : `Все упражнения (ещё ${hiddenCount})`}
                  </button>
                )}
                {selectedEx && progressChart.length > 1 && (
                  <div className="card mb-12" style={{ marginTop: 12 }}>
                    <h3 className="mb-8">{progress?.exercise_name ?? selectedEx} — прогресс</h3>
                    <Chart data={progressChart} xKey="date" yKey="weight" unit=" kg" color="var(--green)" />
                  </div>
                )}
              </>
            )
          })()}

          <div className="section-heading" style={{ marginTop: 24 }}>
            <h2>Сравнение периодов</h2>
          </div>
          {(() => {
            const { p1, p2 } = computePeriods(days)
            return (
              <div className="card" style={{ padding: '14px 16px', marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <span className="hint" style={{ fontSize: 12 }}>Период сравнения</span>
                  <strong style={{ color: 'var(--accent)', fontSize: 15 }}>{daysLabel(days)}</strong>
                </div>
                <input
                  type="range" min={1} max={30} value={days}
                  onChange={e => { setDays(+e.target.value); setCompareResult(null) }}
                  style={{ width: '100%', accentColor: 'var(--accent)' }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12 }}>
                  <div>
                    <span className="hint">Сейчас: </span>
                    <span>{fmtShort(p1.start)} — {fmtShort(p1.end)}</span>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span className="hint">До этого: </span>
                    <span>{fmtShort(p2.start)} — {fmtShort(p2.end)}</span>
                  </div>
                </div>
              </div>
            )
          })()}
          <button className="btn btn-primary" onClick={loadCompare} disabled={compareLoading}>
            {compareLoading ? 'Считаю…' : 'Сравнить'}
          </button>

          {compareResult && (() => {
            const r1 = compareResult.period1
            const r2 = compareResult.period2
            const tdL = { padding: '7px 8px', color: 'var(--hint)', fontSize: 12 } as const
            const tdV = { padding: '7px 8px', textAlign: 'center' as const, fontWeight: 600 }
            const tdD = { padding: '7px 8px', textAlign: 'center' as const, fontSize: 12 }
            const sep = { borderTop: '1px solid var(--border)' }

            function DeltaCell({ v1, v2 }: { v1: number | null; v2: number | null }) {
              if (v1 === null || v2 === null) return <td style={tdD}>—</td>
              const diff = +(v1 - v2).toFixed(1)
              if (diff === 0) return <td style={{ ...tdD, color: 'var(--hint)' }}>=</td>
              return <td style={{ ...tdD, color: deltaColor(diff) }}>{diff > 0 ? '+' : ''}{diff}</td>
            }

            return (
              <div className="card" style={{ marginTop: 12, overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th style={{ ...tdL, fontWeight: 400 }} />
                      <th style={{ ...tdV, color: 'var(--accent)' }}>Сейчас</th>
                      <th style={{ ...tdV, color: 'var(--hint)', fontWeight: 400 }}>До этого</th>
                      <th style={{ ...tdD, color: 'var(--hint)', fontWeight: 400 }}>Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={sep}>
                      <td style={tdL}>Тренировок</td>
                      <td style={tdV}>{r1.sessions_count}</td>
                      <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{r2.sessions_count}</td>
                      <DeltaCell v1={r1.sessions_count} v2={r2.sessions_count} />
                    </tr>
                    <tr style={sep}>
                      <td style={tdL}>Объём (кг)</td>
                      <td style={tdV}>{Math.round(r1.total_volume).toLocaleString('ru-RU')}</td>
                      <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{Math.round(r2.total_volume).toLocaleString('ru-RU')}</td>
                      <DeltaCell v1={r1.total_volume} v2={r2.total_volume} />
                    </tr>
                    {(r1.avg_bodyweight !== null || r2.avg_bodyweight !== null) && (
                      <tr style={sep}>
                        <td style={tdL}>Вес тела (ср.)</td>
                        <td style={tdV}>{r1.avg_bodyweight !== null ? `${r1.avg_bodyweight} кг` : '—'}</td>
                        <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{r2.avg_bodyweight !== null ? `${r2.avg_bodyweight} кг` : '—'}</td>
                        <td style={tdD}>—</td>
                      </tr>
                    )}
                    {r1.top_exercises.map(ex => {
                      const ex2 = r2.top_exercises.find(e => e.name === ex.name)
                      return (
                        <tr key={ex.name} style={sep}>
                          <td style={tdL}>{ex.name}</td>
                          <td style={tdV}>{ex.max_weight} кг</td>
                          <td style={{ ...tdV, fontWeight: 400, color: 'var(--hint)' }}>{ex2 ? `${ex2.max_weight} кг` : '—'}</td>
                          <DeltaCell v1={ex.max_weight} v2={ex2?.max_weight ?? null} />
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )
          })()}
        </section>
      )}

      {/* ── Body tab ────────────────────────────────────────────────── */}
      {activeSection === 'body' && (
        <section className="content-section">
          <div className="section-heading">
            <h2>Вес тела</h2>
            {currentWeight && <span>{currentWeight.weight_kg} кг</span>}
          </div>
          <div className="metric-grid">
            {currentWeight && (
              <div className="stat-tile">
                <span className="stat-tile__label">Текущий</span>
                <span className="stat-tile__value stat-tile__value--accent">{currentWeight.weight_kg} кг</span>
              </div>
            )}
            {bwEntries.length >= 2 && (() => {
              const diff = +(bwEntries[bwEntries.length - 1].weight_kg - bwEntries[0].weight_kg).toFixed(1)
              return (
                <div className="stat-tile">
                  <span className="stat-tile__label">Изменение</span>
                  <span className={`stat-tile__value ${diff <= 0 ? 'stat-tile__value--green' : 'stat-tile__value--accent'}`}>
                    {diff > 0 ? '+' : ''}{diff} кг
                  </span>
                </div>
              )
            })()}
          </div>
          <div className="card compact-form">
            <input
              type="number" className="form-input" value={weightInput}
              onChange={e => setWeightInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && logWeight()}
              placeholder="75.5" step="0.1" min="20" max="300" inputMode="decimal"
            />
            <button className="btn btn-primary btn-sm" onClick={logWeight} disabled={weightSaving}>
              {weightSaving ? '...' : 'Добавить'}
            </button>
          </div>
          {weightError && <p className="form-error">{weightError}</p>}
          {bwChart.length > 1 && (
            <div className="card">
              <Chart data={bwChart} xKey="date" yKey="weight" unit=" кг" color="var(--accent)" />
            </div>
          )}
          {bwEntries.length > 0 && (
            <div className="card">
              <h3 className="mb-8">История</h3>
              {[...bwEntries].reverse().slice(0, 10).map(e => (
                <div key={e.id} className="flex-between" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                  <span className="hint" style={{ fontSize: 13 }}>
                    {utc(e.logged_at).toLocaleDateString('ru-RU', { timeZone: MSK, day: 'numeric', month: 'short' })}
                  </span>
                  <span style={{ fontWeight: 600 }}>{e.weight_kg} кг</span>
                  <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '4px 10px', fontSize: 12 }} onClick={() => deleteWeight(e.id)}>✕</button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ── Schedule tab ────────────────────────────────────────────── */}
      {!user?.is_admin && activeSection === 'schedule' && (
        <section className="content-section">
          <div className="section-heading">
            <h2>Записаться</h2>
            {myBookings.length > 0 && <span>{myBookings.length} записей</span>}
          </div>

          <div className="schedule-calendar-header">
            {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(d => <span key={d}>{d}</span>)}
          </div>
          <div className="schedule-calendar-grid">
            {Array.from({ length: (scheduleDays[0].getUTCDay() + 6) % 7 }, (_, i) => <div key={`e${i}`} />)}
            {scheduleDays.map(d => {
              const dateKey = toDateStr(d)
              const active = dateKey === toDateStr(selectedDate)
              const hasMyBooking = myBookings.some(b => b.slot_time.startsWith(dateKey))
              return (
                <button
                  key={dateKey}
                  onClick={() => setSelectedDate(d)}
                  className={`schedule-cal-btn${active ? ' schedule-cal-btn--active' : ''}`}
                >
                  <span className="schedule-cal-btn__num">{d.getUTCDate()}</span>
                  {hasMyBooking && <span className="schedule-cal-dot" />}
                </button>
              )
            })}
          </div>

          {scheduleError && <div className="schedule-error">{scheduleError}</div>}

          <p className="schedule-section-label">
            {selectedDate.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>

          {loadingSlots ? (
            <div className="schedule-slot-grid">
              {Array.from({ length: 9 }).map((_, i) => (
                <div key={i} className="skeleton" style={{ height: 52, borderRadius: 12 }} />
              ))}
            </div>
          ) : (
            <div className="schedule-slot-grid">
              {slots.map(slot => {
                const isMine = slot.myBooking !== null
                const isBooking = bookingSlot === slot.utcStr
                const isCancelling = isMine && cancellingId === slot.myBooking?.id
                const disabled = (slot.isTaken && !isMine) || !!bookingSlot || !!cancellingId
                let cls = 'schedule-slot'
                if (isMine) cls += ' schedule-slot--mine'
                else if (slot.isTaken) cls += ' schedule-slot--taken'
                return (
                  <button
                    key={slot.utcStr}
                    className={cls}
                    disabled={disabled && !isMine}
                    onClick={() => isMine ? handleCancelSlot(slot.myBooking!.id) : handleBook(slot.utcStr)}
                  >
                    {isBooking || isCancelling ? (
                      <span className="schedule-slot__sub">…</span>
                    ) : (
                      <>
                        <span>{formatSlotLocal(slot.utcStr)}</span>
                        {isMine && <span className="schedule-slot__sub">Отменить</span>}
                        {slot.isTaken && !isMine && <span className="schedule-slot__sub">Занято</span>}
                      </>
                    )}
                  </button>
                )
              })}
              {slots.length === 0 && (
                <p className="hint" style={{ gridColumn: '1/-1', padding: '12px 0' }}>Нет доступных слотов на этот день.</p>
              )}
            </div>
          )}

          {myBookings.length > 0 && (
            <div className="schedule-bookings">
              <p className="schedule-section-label">Мои записи</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {myBookings.map(b => (
                  <div key={b.id} className="card schedule-booking-row">
                    <span>{formatBookingFull(b.slot_time)}</span>
                    <button className="schedule-cancel-btn" onClick={() => handleCancelSlot(b.id)} disabled={cancellingId === b.id}>
                      {cancellingId === b.id ? '…' : 'Отменить'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ── Admin tab ───────────────────────────────────────────────── */}
      {user?.is_admin && activeSection === 'admin' && (
        <section className="content-section">
          <div className="admin-mode-tabs">
            <button
              className={adminMode === 'schedule' ? 'is-active' : ''}
              onClick={() => { setAdminMode('schedule'); setSelectedClient(null) }}
            >Расписание</button>
            <button
              className={adminMode === 'clients' ? 'is-active' : ''}
              onClick={() => setAdminMode('clients')}
            >Клиенты</button>
          </div>

          {adminMode === 'clients' && selectedClient && (
            <ClientPortfolio
              clientId={selectedClient.id}
              clientName={selectedClient.name}
              onBack={() => setSelectedClient(null)}
            />
          )}

          {adminMode === 'clients' && !selectedClient && (
            <>
              <div className="section-heading"><h2>Клиенты ({adminUsers.length})</h2></div>
              {adminUsers.length === 0 && (
                <div className="card"><p className="hint">Пока нет клиентов</p></div>
              )}
              {adminUsers.map(u => (
                <div
                  key={u.id}
                  className="client-list-row"
                  onClick={() => setSelectedClient({ id: u.id, name: u.first_name })}
                >
                  <div>
                    <div className="client-list-row__name">{u.first_name}</div>
                    <div className="client-list-row__sub">{u.username ? `@${u.username}` : `id ${u.id}`}</div>
                  </div>
                  <span className="client-list-row__chev">›</span>
                </div>
              ))}
            </>
          )}

          {adminMode === 'schedule' && (
          <div>
          <div className="section-heading">
            <h2>Расписание</h2>
          </div>

          <div className="schedule-calendar-header">
            {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(d => <span key={d}>{d}</span>)}
          </div>
          <div className="schedule-calendar-grid">
            {Array.from({ length: (scheduleDays[0].getUTCDay() + 6) % 7 }, (_, i) => <div key={`e${i}`} />)}
            {scheduleDays.map(d => {
              const dateKey = toDateStr(d)
              const active = dateKey === toDateStr(adminDate)
              const dayBookings = bookingsByDate.get(dateKey) ?? []
              return (
                <button
                  key={dateKey}
                  onClick={() => { setAdminDate(d); setAdminPickingSlot(null) }}
                  className={`schedule-cal-btn${active ? ' schedule-cal-btn--active' : ''}`}
                >
                  <span className="schedule-cal-btn__num">{d.getUTCDate()}</span>
                  {dayBookings.map(b => (
                    <span key={b.booking_id} className="schedule-cal-entry">
                      {formatSlotLocal(b.slot_time)} {b.username ? `@${b.username}` : b.first_name.slice(0, 6)}
                    </span>
                  ))}
                </button>
              )
            })}
          </div>

          {adminError && <div className="schedule-error">{adminError}</div>}

          <p className="schedule-section-label">
            {adminDate.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>

          {adminLoadingSlots ? (
            <div className="schedule-slot-grid">
              {Array.from({ length: 9 }).map((_, i) => (
                <div key={i} className="skeleton" style={{ height: 52, borderRadius: 12 }} />
              ))}
            </div>
          ) : (
            <>
              {availability && (
                <div className="schedule-slot-grid">
                  {Array.from(
                    { length: availability.working_hours_end - availability.working_hours_start },
                    (_, i) => {
                      const hour = availability.working_hours_start + i
                      const utcStr = slotUtcStr(toDateStr(adminDate), hour)
                      const booked = adminSlots.find(s => s.slot_time.startsWith(utcStr.slice(0, 16)))
                      const isCancelling = booked ? adminCancellingId === booked.booking_id : false
                      const isPicking = adminPickingSlot === utcStr

                      if (booked) {
                        return (
                          <button
                            key={utcStr}
                            className="schedule-slot schedule-slot--mine"
                            disabled={isCancelling}
                            onClick={() => adminCancel(booked.booking_id)}
                          >
                            {isCancelling ? (
                              <span className="schedule-slot__sub">…</span>
                            ) : (
                              <>
                                <span>{formatSlotLocal(utcStr)}</span>
                                <span className="schedule-slot__sub">{booked.username ? `@${booked.username}` : booked.first_name}</span>
                              </>
                            )}
                          </button>
                        )
                      }

                      return (
                        <button
                          key={utcStr}
                          className={`schedule-slot${isPicking ? ' schedule-slot--mine' : ''}`}
                          onClick={() => { setAdminPickingSlot(isPicking ? null : utcStr); setAdminSelectedUser('') }}
                        >
                          <span>{formatSlotLocal(utcStr)}</span>
                          {isPicking && <span className="schedule-slot__sub">выбери клиента ↓</span>}
                        </button>
                      )
                    }
                  )}
                </div>
              )}

              {adminPickingSlot && (
                <div className="card" style={{ marginTop: 12, padding: '14px 16px' }}>
                  <p className="hint" style={{ marginBottom: 8, fontSize: 12 }}>Запись на {formatSlotLocal(adminPickingSlot)}</p>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <select
                      className="form-input"
                      value={adminSelectedUser}
                      onChange={e => setAdminSelectedUser(e.target.value === '' ? '' : Number(e.target.value))}
                      style={{ flex: 1 }}
                    >
                      <option value="">— выбери клиента —</option>
                      {adminUsers.map(u => (
                        <option key={u.id} value={u.id}>
                          {u.first_name}{u.username ? ` (@${u.username})` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn btn-primary btn-sm"
                      style={{ width: 'auto', padding: '0 16px' }}
                      onClick={() => adminBook(adminPickingSlot)}
                      disabled={adminSelectedUser === '' || adminBookingLoading}
                    >
                      {adminBookingLoading ? '…' : 'Записать'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {adminSlots.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <p className="schedule-section-label">Записи на день</p>
              {adminSlots.map(s => (
                <div key={s.booking_id} className="card schedule-booking-row" style={{ marginBottom: 8 }}>
                  <div>
                    <span>{formatSlotLocal(s.slot_time)}</span>
                    <span className="hint" style={{ marginLeft: 8, fontSize: 12 }}>{s.first_name}{s.username ? ` (@${s.username})` : ''}</span>
                  </div>
                  <button className="schedule-cancel-btn" onClick={() => adminCancel(s.booking_id)} disabled={adminCancellingId === s.booking_id}>
                    {adminCancellingId === s.booking_id ? '…' : 'Отменить'}
                  </button>
                </div>
              ))}
            </div>
          )}
          </div>
          )}
        </section>
      )}

      {/* ── Bottom tab nav ──────────────────────────────────────────── */}
      <nav className="command-nav" aria-label="Primary">
        <button className={activeSection === 'train' ? 'is-active' : ''} onClick={() => setActiveSection('train')}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 6v12M18 6v12M3 9v6M21 9v6M6 12h12" />
          </svg>
          Трен-ки
        </button>
        <button className={activeSection === 'stats' ? 'is-active' : ''} onClick={() => setActiveSection('stats')}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M5 19V11M12 19V5M19 19v-7" />
          </svg>
          Стат.
        </button>
        <button className={activeSection === 'body' ? 'is-active' : ''} onClick={() => setActiveSection('body')}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 19h12a2 2 0 0 0 1.9-2.6l-2.5-8A2 2 0 0 0 15.5 7h-7a2 2 0 0 0-1.9 1.4l-2.5 8A2 2 0 0 0 6 19Z" />
            <path d="M12 7V4" />
          </svg>
          Тело
        </button>
        {user?.is_admin ? (
          <button className={activeSection === 'admin' ? 'is-active' : ''} onClick={() => setActiveSection('admin')}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 2a5 5 0 1 0 0 10A5 5 0 0 0 12 2Z" />
              <path d="M20 21a8 8 0 1 0-16 0" />
              <circle cx="19" cy="19" r="3" fill="currentColor" stroke="none" />
              <path d="M19 17v2l1 1" stroke="white" strokeWidth="1.5" />
            </svg>
            Тренер
          </button>
        ) : (
          <button className={activeSection === 'schedule' ? 'is-active' : ''} onClick={() => setActiveSection('schedule')}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
              <circle cx="12" cy="16" r="2" fill="currentColor" stroke="none" />
            </svg>
            Запись
          </button>
        )}
      </nav>
    </div>
  )
}
