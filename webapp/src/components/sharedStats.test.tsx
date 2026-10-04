import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { mockApi, requestedUrls } from '../test/mockApi'
import ExerciseProgressChart from './ExerciseProgressChart'
import PeriodCompare from './PeriodCompare'

// The athlete's own stats tab uses the same components with the '/api' prefix.

describe('ExerciseProgressChart', () => {
  it("loads the athlete's own progress from /api", async () => {
    const fetchMock = mockApi({
      '/api/stats/exercise/%D0%9F%D1%80%D0%B8%D1%81%D0%B5%D0%B4': {
        exercise_name: 'Присед',
        data: [{ date: '2026-09-10T10:00:00', max_weight: 100 }],
      },
    })
    render(<ExerciseProgressChart apiPrefix="/api" exerciseName="Присед" />)

    expect(await screen.findByText('Присед — прогресс')).toBeTruthy()
    expect(screen.getByText(/нужны хотя бы две тренировки/)).toBeTruthy()
    expect(requestedUrls(fetchMock)).toEqual(['/api/stats/exercise/%D0%9F%D1%80%D0%B8%D1%81%D0%B5%D0%B4'])
  })
})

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
