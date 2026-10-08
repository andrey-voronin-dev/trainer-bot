export interface User {
  id: number
  username: string | null
  first_name: string
  created_at: string
  is_admin: boolean
  favorite_exercises: string[]
  trainer_name?: string | null  // whom bookings are with
}

/** The weekly goal and the streak: training days (strength or boxing) a week, Moscow weeks. */
export interface Goal {
  goal: number
  done: number  // training days this week so far
  streak: number  // weeks in a row that reached the goal
  best: number
  week_start: string  // YYYY-MM-DD, Monday
}

/** A client at a glance for the trainer (TR16, TR18). */
export interface ClientOverview {
  id: number
  first_name: string
  username: string | null
  weight_kg: number | null
  weight_date: string | null
  weight_avg7: number | null
  weight_week: number | null  // the 7-day mean against the one a week earlier
  last_workout: { date: string; kind: WorkoutKind; notes: string | null; exercises: string[] } | null
  goal: Goal
}

export interface AdminUser {
  id: number
  first_name: string
  username: string | null
  last_done?: string | null  // Moscow date (YYYY-MM-DD) of the last finished workout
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

/** One set as stored: the weight as entered (per side if per_side), 0 = body weight. */
export interface WorkoutSet {
  id: number
  exercise: string
  set_no: number
  weight_kg: number
  per_side: boolean
  reps: number
  side: 'R' | 'L' | null
  warmup: boolean
  rpe: number | null
  effort?: Effort | null  // «Пометки» of the set (since 07.10.2026)
  note?: string | null
  client_uid: string
}

export type Effort = 'easy' | 'fail_first' | 'assisted'

/** An exercise of a workout. effort and note: marks of the whole exercise, from before
 *  07.10.2026; since then marks are per set (WorkoutSet). */
export interface SessionExercise {
  exercise: string
  order: number
  effort: Effort | null
  note: string | null
}

/** strength: logged set by set; boxing / other: a workout written as text in notes. */
export type WorkoutKind = 'strength' | 'boxing' | 'other'

export interface WorkoutSession {
  id: number
  user_id: number
  started_at: string
  finished_at: string | null
  notes: string | null
  kind: WorkoutKind
  exercises: SessionExercise[]
  sets: WorkoutSet[]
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
  max_weight: number  // the heaviest working set, full weight
  reps?: number  // of that set
  last_done?: string | null  // Moscow date the exercise was last done
}

export interface ExerciseProgressPoint {
  date: string
  max_weight: number
  max_reps?: number  // the most reps of a working set: progress of a bodyweight exercise
}

export interface ExerciseProgress {
  exercise_name: string | null
  data: ExerciseProgressPoint[]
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

/** A plan: a name and exercises in order, without sets (stored as a template on the server).
 *  Lists come in the order of the person's queue: the first is the next to do. */
export interface Plan {
  id: number
  user_id: number
  name: string
  created_at: string
  exercises: string[]
  last_done: string | null  // Moscow date (YYYY-MM-DD) of the last finished strength workout by it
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

// ── Workout in progress (/api/live) ─────────────────────────────────────

export interface LastSet {
  weight_kg: number
  per_side: boolean
  reps: number
  side: 'R' | 'L' | null
  warmup: boolean
}

/** The person's sets of this exercise in their last finished workout. */
export interface LastSets {
  date: string  // Moscow date, "YYYY-MM-DD"
  sets: LastSet[]
}

/** The heaviest set of the last workout with an exercise (/api/live/last-all). */
export interface LastTop {
  exercise: string
  date: string  // Moscow date, "YYYY-MM-DD"
  weight_kg: number  // full weight, both sides
  reps: number
}

export type LiveSet = Omit<WorkoutSet, 'exercise'>

export interface LiveExercise extends SessionExercise {
  last: LastSets | null
  sets: LiveSet[]
}

export interface LiveSession {
  session_id: number
  user: { id: number; first_name: string }
  exercises: LiveExercise[]
}

export interface LiveWorkout {
  joint_id: string | null
  started_at: string  // UTC, "…Z"
  sessions: LiveSession[]
}

export interface NewSetRequest {
  client_uid: string
  exercise: string
  set_no: number
  weight_kg: number
  per_side: boolean
  reps: number
  side: 'R' | 'L' | null
  warmup: boolean
  effort?: Effort | null
  note?: string | null
}

// ── Exercise dictionary (/api/exercises) ────────────────────────────────

export interface DictionaryExercise {
  name: string
  group: string
  synonyms: string[]
  custom: boolean
}

export interface ExerciseDictionary {
  format: string
  version: number
  groups: string[]
  exercises: DictionaryExercise[]
}
