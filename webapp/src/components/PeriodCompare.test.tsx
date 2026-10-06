import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { mockApi, requestedUrls } from '../test/mockApi'
import PeriodCompare from './PeriodCompare'

// The athlete's own stats use the same component as the trainer's view of a client, with '/api'.

describe('PeriodCompare', () => {
  it("compares the athlete's own periods via /api", async () => {
    const empty = { sessions_count: 0, total_volume: 0, top_exercises: [], avg_bodyweight: null }
    const fetchMock = mockApi({ '/api/stats/compare': { period1: empty, period2: empty } })
    render(<PeriodCompare apiPrefix="/api" />)

    fireEvent.change(screen.getByLabelText('Длина периода, дней'), { target: { value: '14' } })
    expect(screen.getByText('14 дней')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Сравнить' }))

    expect(await screen.findByText('Тренировок')).toBeTruthy()
    const [url] = requestedUrls(fetchMock)
    const params = new URL(url, 'http://x').searchParams
    const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1
    expect(url.startsWith('/api/stats/compare?')).toBe(true)
    expect(days(params.get('p1_start')!, params.get('p1_end')!)).toBe(14)
    expect(days(params.get('p2_start')!, params.get('p2_end')!)).toBe(14)
  })
})
