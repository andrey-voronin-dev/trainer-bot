import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockApi, requestedUrls } from '../test/mockApi'
import PeriodCompare from './PeriodCompare'

// The athlete's own stats use the same component as the trainer's view of a client, with '/api'.

const NOW = '2026-10-04T22:30:00Z'  // already the 5th in Moscow

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { vi.useRealTimers() })

const stats = (sessions_count: number, total_volume: number, avg_bodyweight: number | null, top: [string, number][]) => ({
  sessions_count, total_volume, avg_bodyweight, top_exercises: top.map(([name, max_weight]) => ({ name, max_weight })),
})

describe('PeriodCompare', () => {
  it('a week against the week before, in Moscow days, at once; another length — again', async () => {
    const fetchMock = mockApi({ '/api/stats/compare': { period1: stats(0, 0, null, []), period2: stats(0, 0, null, []) } })
    render(<PeriodCompare apiPrefix="/api" />)

    await waitFor(() => expect(requestedUrls(fetchMock)).toHaveLength(1))
    const params = new URL(requestedUrls(fetchMock)[0], 'http://x').searchParams
    expect([...params.values()]).toEqual(['2026-09-29', '2026-10-05', '2026-09-22', '2026-09-28'])

    fireEvent.click(screen.getByRole('radio', { name: 'месяц' }))
    await waitFor(() => expect(requestedUrls(fetchMock)).toHaveLength(2))
    const month = new URL(requestedUrls(fetchMock)[1], 'http://x').searchParams
    expect(month.get('p1_start')).toBe('2026-09-06')
    expect(month.get('p2_end')).toBe('2026-09-05')
  })

  it('more is green, less is grey (not amber); the body weight is neutral; commas in numbers', async () => {
    mockApi({
      '/api/stats/compare': {
        period1: stats(3, 9000, 78.2, [['Присед', 110], ['Жим лёжа', 80]]),
        period2: stats(4, 7000, 79, [['Присед', 105]]),
      },
    })
    render(<PeriodCompare apiPrefix="/api" />)

    expect(await screen.findByText('+5')).toBeTruthy()
    expect((screen.getByText('+5') as HTMLElement).style.color).toBe('var(--green)')
    expect((screen.getByText('−1') as HTMLElement).style.color).toBe('var(--hint)')
    expect((screen.getByText('−0,8') as HTMLElement).style.color).toBe('var(--hint)')
    expect(screen.getByText('78,2')).toBeTruthy()
    expect(screen.getByText('+2000')).toBeTruthy()
  })
})
