import { describe, expect, it } from 'vitest'
import type { BodyWeightEntry } from '../api/types'
import { changeColor, signed, weightSummary } from './weight'

let id = 0
const at = (day: string, kg: number, hour = 9): BodyWeightEntry => ({
  id: ++id, user_id: 1, weight_kg: kg, logged_at: `${day}T${String(hour).padStart(2, '0')}:00:00`,
})

describe('Weight: the mean of seven days and its change in a week (as the server counts)', () => {
  it('the same numbers as bot/db/overview.py for the same entries', () => {
    const w = weightSummary([
      at('2026-09-20', 83.0),
      at('2026-09-21', 82.4), at('2026-09-25', 82.2), at('2026-09-27', 82.0),
      at('2026-09-28', 81.9), at('2026-10-02', 82.3),
      at('2026-10-04', 81.6, 6), at('2026-10-04', 81.5, 7),  // the last of the day counts
    ], '2026-10-04')
    expect(w).toEqual({ kg: 81.5, day: '2026-10-04', avg7: 81.9, weekChange: -0.3 })
  })

  it('a day in Moscow: 21:30 UTC is already tomorrow', () => {
    const w = weightSummary([at('2026-10-03', 80, 21)], '2026-10-04')
    expect(w!.day).toBe('2026-10-04')
  })

  it('no entries in a week: no mean, no change; half up like the server', () => {
    expect(weightSummary([], '2026-10-04')).toBeNull()
    expect(weightSummary([at('2026-09-01', 70)], '2026-10-04')).toMatchObject({ avg7: null, weekChange: null })
    expect(weightSummary([at('2026-10-03', 82.2), at('2026-10-04', 82.3)], '2026-10-04')!.avg7).toBe(82.3)
  })

  it('a change from 0,2 kg is green; signs for the digits', () => {
    expect(changeColor(-0.3)).toBe('var(--green)')
    expect(changeColor(0.1)).toBe('var(--text)')
    expect(changeColor(null)).toBe('var(--hint)')
    expect(signed(0.2)).toEqual({ sign: '+', digits: '0.2' })
    expect(signed(-1.25)).toEqual({ sign: '-', digits: '1.3' })
  })
})
