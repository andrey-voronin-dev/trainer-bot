export interface User {
  id: number
  username: string | null
  first_name: string
  created_at: string
  is_admin: boolean
  favorite_exercises: string[]
}

export interface AdminUser {
  id: number
  first_name: string
  username: string | null
}

export interface ClientProfile {
  id: number
  username: string | null
  first_name: string
  created_at: string
  sessions_count: number
  last_session_at: string | null
  current_weight: number | null
}

export interface AdminBookingSlot {
  booking_id: number
  slot_time: string
  user_id: number
  first_name: string
  username: string | null
}

export interface ExerciseEntry {
  id: number
  name: string
  sets: number
  reps: number
  weight_kg: number
  order: number
}

export interface WorkoutSession {
  id: number
  user_id: number
  started_at: string
  finished_at: string | null
  notes: string | null
  exercises: ExerciseEntry[]
}

export interface SessionsListResponse {
  sessions: WorkoutSession[]
  has_more: boolean
}

export interface BodyWeightEntry {
  id: number
  user_id: number
  weight_kg: number
  logged_at: string
}

export interface ExercisePR {
  name: string
  max_weight: number
}

export interface ExerciseProgressPoint {
  date: string
  max_weight: number
}

export interface ExerciseProgress {
  exercise_name: string | null
  data: ExerciseProgressPoint[]
}

export interface TemplateExercise {
  id: number
  name: string
  sets: number
  reps: number
  weight_kg: number
  order: number
}

export interface PeriodTopExercise {
  name: string
  max_weight: number
}

export interface PeriodStats {
  sessions_count: number
  total_volume: number
  top_exercises: PeriodTopExercise[]
  avg_bodyweight: number | null
}

export interface PeriodCompareResponse {
  period1: PeriodStats
  period2: PeriodStats
}

export interface WorkoutTemplate {
  id: number
  user_id: number
  name: string
  created_at: string
  exercises: TemplateExercise[]
}

export interface Booking {
  id: number
  user_id: number
  slot_time: string  // UTC ISO-8601, e.g. "2025-05-01T10:00:00"
  status: string     // "active" | "cancelled"
  created_at: string
}

export interface AvailabilityResponse {
  date: string            // "YYYY-MM-DD"
  booked_slots: string[]  // UTC ISO-8601 datetimes of taken slots
  working_hours_start: number
  working_hours_end: number
}

export interface WeekDayStats {
  weekday: number       // 0=Пн … 6=Вс
  duration_min: number
  sessions_count: number
}

export interface WeekStats {
  days: WeekDayStats[]
  total_volume_week: number
  total_sessions_week: number
  week_start_iso: string
}
