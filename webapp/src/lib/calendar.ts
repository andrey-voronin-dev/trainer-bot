// Calendar days are Moscow dates as "YYYY-MM-DD"; the arithmetic runs in UTC so the phone's
// own time zone never shifts a day.

export const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']
const WEEKDAYS_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье']
const MONTHS_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`)
const asIso = (d: Date) => d.toISOString().slice(0, 10)

export function addDays(iso: string, n: number): string {
  const d = asDate(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return asIso(d)
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayOf(iso: string): number {
  return (asDate(iso).getUTCDay() + 6) % 7
}

export function mondayOf(iso: string): string {
  return addDays(iso, -weekdayOf(iso))
}

export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

/** The first day of the month `offset` months from the one of `iso`. */
export function monthStart(iso: string, offset = 0): string {
  const d = asDate(iso)
  return asIso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)))
}

/** Whole weeks, Monday to Sunday, that cover the month starting on `first`. */
export function monthGrid(first: string): string[] {
  const d = asDate(first)
  const last = asIso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))
  const days: string[] = []
  for (let day = mondayOf(first); day <= addDays(mondayOf(last), 6); day = addDays(day, 1)) days.push(day)
  return days
}

export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7)

/** «Сегодня, 4 октября», «Четверг, 1 октября». */
export function dayTitle(iso: string, today: string): string {
  const d = asDate(iso)
  const name = iso === today ? 'Сегодня' : WEEKDAYS_FULL[weekdayOf(iso)]
  return `${name}, ${d.getUTCDate()} ${MONTHS_GENITIVE[d.getUTCMonth()]}`
}

/** «ср, 7 октября». */
export function shortDayTitle(iso: string): string {
  const d = asDate(iso)
  return `${WEEKDAYS[weekdayOf(iso)]}, ${d.getUTCDate()} ${MONTHS_GENITIVE[d.getUTCMonth()]}`
}

/** «Октябрь 2026». */
export function monthTitle(first: string): string {
  const d = asDate(first)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** «28.09». */
export function shortDate(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
}

export const dayNumber = (iso: string) => String(Number(iso.slice(8, 10)))
