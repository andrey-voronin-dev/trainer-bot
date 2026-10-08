import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockApi, requestedUrls, requests } from '../../test/mockApi'
import StatsView from './StatsView'

const NOW = '2026-10-04T12:00:00Z'
const enc = encodeURIComponent

const RECORDS = [
  { name: 'Становая тяга', max_weight: 140, reps: 5, last_done: '2026-09-20' },
  { name: 'Присед', max_weight: 110, reps: 6, last_done: '2026-10-04' },
  { name: 'Румынская тяга', max_weight: 110, reps: 6, last_done: '2026-10-01' },
  { name: 'Жим в Смите', max_weight: 50, reps: 10, last_done: '2026-09-30' },
  { name: 'Тяга верхнего блока', max_weight: 60, reps: 10, last_done: '2026-09-28' },
  { name: 'Выпады', max_weight: 22.5, reps: 12, last_done: '2026-09-01' },
]
const point = (date: string, max_weight: number) => ({ date: `${date}T15:00:00`, max_weight })
const SQUAT = {
  exercise_name: 'Присед',
  data: [
    point('2026-08-25', 95), point('2026-09-01', 100), point('2026-09-08', 97.5), point('2026-09-15', 105),
    point('2026-09-22', 105), point('2026-09-29', 110), point('2026-10-04', 110),
  ],
}

function setup(prefix = '/api') {
  const fetchMock = mockApi({
    [`${prefix}/stats/prs`]: RECORDS,
    [`${prefix}/stats/exercise/${enc('Присед')}`]: SQUAT,
    [`${prefix}/stats/exercise/${enc('Румынская тяга')}`]: { exercise_name: 'Румынская тяга', data: [point('2026-10-01', 110)] },
    [`${prefix}/stats/compare`]: {
      period1: { sessions_count: 3, total_volume: 9000, top_exercises: [], avg_bodyweight: null },
      period2: { sessions_count: 2, total_volume: 7000, top_exercises: [], avg_bodyweight: null },
    },
  })
  const onBack = vi.fn()
  render(<StatsView apiPrefix={prefix} title={prefix === '/api' ? 'Статистика' : 'Иван · статистика'} onBack={prefix === '/api' ? undefined : onBack} />)
  return { fetchMock, onBack }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { vi.useRealTimers() })

const top = () => screen.getByRole('region', { name: 'Лучший вес' })
const recordRows = () => within(screen.getByRole('region', { name: 'Рекорды' })).getAllByRole('button', { pressed: undefined })
  .filter(b => b.hasAttribute('aria-pressed'))

describe('Statistics: the best weight, its last workouts, the records', () => {
  it('the exercise done last: its record in cells, the month change, a bar per last workout', async () => {
    setup()
    await waitFor(() => expect(within(top()).getByText('Присед · лучший вес')).toBeTruthy())
    expect(top().querySelector('.sv-best .sr-only')!.textContent).toBe('110 кг')
    expect(await within(top()).findByText('+10 за месяц')).toBeTruthy()  // 110 now, 100 a month ago
    const chart = await within(top()).findByRole('img')
    expect(chart.querySelectorAll('polygon')).toHaveLength(6 * 14)  // the last six workouts, 14 lights each
    expect([...chart.querySelectorAll('text')].map(t => t.textContent)).toEqual(['01.09', '08.09', '15.09', '22.09', '29.09', '04.10'])
    const lit = [...chart.querySelectorAll('polygon')].filter(p => (p as SVGElement).style.fill === 'var(--accent)')
    expect(lit.length).toBeGreaterThan(0)
  })

  it('records: done lately first, five of them, the best set; a tap shows that exercise', async () => {
    const { fetchMock } = setup()
    await waitFor(() => expect(recordRows()).toHaveLength(5))
    expect(recordRows().map(r => r.textContent)).toEqual([
      'Присед110 × 6', 'Румынская тяга110 × 6', 'Жим в Смите50 × 10', 'Тяга верхнего блока60 × 10', 'Становая тяга140 × 5',
    ])
    expect(recordRows()[0].getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Показать все' }))
    expect(recordRows().map(r => r.textContent)).toContain('Выпады22.5 × 12')

    fireEvent.click(recordRows()[1])
    await waitFor(() => expect(within(top()).getByText('Румынская тяга · лучший вес')).toBeTruthy())
    expect(within(top()).queryByText(/за месяц/)).toBeNull()  // nothing from a month ago
    expect(requests(fetchMock)).toContain(`GET /api/stats/exercise/${enc('Румынская тяга')}`)
  })

  it('the trainer looks at a client: the same through the client’s address; «Сравнить два периода»', async () => {
    const prefix = '/api/admin/clients/5'
    const { fetchMock, onBack } = setup(prefix)
    await waitFor(() => expect(within(top()).getByText('Присед · лучший вес')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Сравнить два периода' }))
    const sheet = screen.getByRole('dialog', { name: 'Сравнить два периода' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Сравнить' }))
    expect(await within(sheet).findByText('Тренировок')).toBeTruthy()

    expect(requestedUrls(fetchMock).every(u => u.startsWith(prefix))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('nothing yet: says when it appears', async () => {
    mockApi({ '/api/stats/prs': [] })
    render(<StatsView apiPrefix="/api" title="Статистика" />)
    expect(await screen.findByText('Статистика появится после первой силовой тренировки')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Сравнить два периода' })).toBeNull()
  })
})

describe('An exercise done with the body\'s own weight', () => {
  it('the record and the bars are reps, not «лучший вес 0 кг»; the list says «свой вес × 15»', async () => {
    mockApi({
      '/api/stats/prs': [{ name: 'Подтягивания', max_weight: 0, reps: 15, last_done: '2026-10-04' }],
      [`/api/stats/exercise/${enc('Подтягивания')}`]: {
        exercise_name: 'Подтягивания',
        data: [
          { date: '2026-08-30T15:00:00', max_weight: 0, max_reps: 11 },
          { date: '2026-10-04T15:00:00', max_weight: 0, max_reps: 15 },
        ],
      },
    })
    render(<StatsView apiPrefix="/api" title="Статистика" />)

    expect(await screen.findByText('Подтягивания · свой вес, больше всего повторов')).toBeTruthy()
    const top = screen.getByRole('region', { name: 'Лучший вес' })
    expect(top.querySelector('.sv-best .sr-only')!.textContent).toBe('15 повторов')
    await waitFor(() => expect(within(top).getByText('+4 за месяц')).toBeTruthy())
    expect(screen.getByLabelText('свой вес, 15 повторов')).toBeTruthy()
  })
})
