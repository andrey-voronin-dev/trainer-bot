import { addDays } from './calendar'
import { mskDate } from './time'

// Booking slots are whole hours in UTC (the server's working hours are UTC too). A day in the app
// is a Moscow day, so its slots can start on the UTC date before it.

/** "2026-10-04T15:00:00" — the form the server stores and compares. */
export const slotString = (utcDate: string, hour: number) => `${utcDate}T${String(hour).padStart(2, '0')}:00:00`

/** The slots of a Moscow day within the working hours, in time order. */
export function daySlots(day: string, hoursStart: number, hoursEnd: number): string[] {
  const slots: string[] = []
  for (const utcDate of [addDays(day, -1), day]) {
    for (let h = hoursStart; h < hoursEnd; h++) {
      const slot = slotString(utcDate, h)
      if (mskDate(slot) === day) slots.push(slot)
    }
  }
  return slots
}

/** The UTC dates whose availability covers a Moscow day. */
export const utcDatesOf = (day: string) => [addDays(day, -1), day]

/** Same slot whatever the server appended ("…:00", "…:00Z"). */
export const sameSlot = (a: string, b: string) => a.slice(0, 16) === b.slice(0, 16)

/** «Андрею», «Илье», «Никите», «Игорю», «Максу»: the dative of a first name for «Запись к …».
 *  Russian names only roughly; an unknown name stays as it is. */
export function dative(name: string): string {
  const n = name.trim()
  if (!/^[А-ЯЁ][а-яё]+$/.test(n)) return n
  if (/й$/.test(n)) return n.slice(0, -1) + 'ю'
  if (/ь$/.test(n)) return n.slice(0, -1) + 'ю'
  if (/ия$/.test(n)) return n.slice(0, -1) + 'и'
  if (/[ая]$/.test(n)) return n.slice(0, -1) + 'е'
  if (/[бвгджзклмнпрстфхцчшщ]$/.test(n)) return n + 'у'
  return n
}
