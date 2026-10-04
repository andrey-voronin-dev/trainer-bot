// All users train in Moscow time (Moscow and Kazan share the zone).
export const MSK = 'Europe/Moscow'

/** Backend datetimes are UTC; some come without 'Z', which would parse as local time. */
export function utc(s: string): Date {
  return new Date(s.endsWith('Z') || s.includes('+') ? s : s + 'Z')
}

/** "18:32" in Moscow time. */
export function mskTime(s: string): string {
  return utc(s).toLocaleTimeString('ru-RU', { timeZone: MSK, hour: '2-digit', minute: '2-digit' })
}

/** "4 окт" in Moscow time. */
export function mskShortDate(s: string): string {
  return utc(s).toLocaleDateString('ru-RU', { timeZone: MSK, day: 'numeric', month: 'short' }).replace('.', '')
}

/** "2026-09-25" → "25.09". */
export function dayMonth(isoDate: string): string {
  const [, m, d] = isoDate.split('-')
  return `${d}.${m}`
}
