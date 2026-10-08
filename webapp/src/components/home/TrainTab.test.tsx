import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Goal, User, WorkoutSession, WorkoutSet } from '../../api/types'
import { bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import TrainTab from './TrainTab'

const NOW = '2026-10-04T12:00:00Z'  // Sunday, 15:00 in Moscow
const TRAINER: User = { id: 900, username: null, first_name: 'Тренер', created_at: '2026-01-01T00:00:00', is_admin: true, favorite_exercises: [] }
const CLIENT: User = { ...TRAINER, id: 21, first_name: 'Илья', is_admin: false, trainer_name: 'Олег' }
const GOAL: Goal = { goal: 4, done: 3, streak: 6, best: 9, week_start: '2026-09-28' }

const DICTIONARY = {
  format: 'trena-exercises', version: 1, groups: ['ноги', 'спина'],
  exercises: [
    { name: 'Присед', group: 'ноги', synonyms: [], custom: false },
    { name: 'Выпады', group: 'ноги', synonyms: [], custom: false },
    { name: 'Тяга гантели', group: 'спина', synonyms: [], custom: false },
  ],
}

let nextSet = 1
const set = (exercise: string, weight_kg: number, reps: number, extra: Partial<WorkoutSet> = {}): WorkoutSet => ({
  id: nextSet++, exercise, set_no: 1, weight_kg, per_side: false, reps, side: null, warmup: false, rpe: null,
  client_uid: `u${nextSet}`, ...extra,
})

function workout(id: number, start: string, minutes: number, kind: WorkoutSession['kind'], sets: WorkoutSet[] = [], notes: string | null = null): WorkoutSession {
  const started = new Date(start)
  return {
    id, user_id: 900, kind, notes, sets,
    started_at: start.replace('Z', ''),
    finished_at: new Date(started.getTime() + minutes * 60_000).toISOString().replace('.000Z', ''),
    exercises: [...new Set(sets.map(s => s.exercise))].map((exercise, i) => ({ exercise, order: i + 1, effort: null, note: null })),
  }
}

const WEEK = [
  workout(1, '2026-09-28T15:00:00Z', 60, 'strength', [
    set('Присед', 20, 10, { warmup: true }), set('Присед', 100, 6, { set_no: 2 }), set('Присед', 100, 6, { set_no: 3 }),
    set('Выпады', 12, 10, { per_side: true }),
  ]),
  workout(2, '2026-09-30T15:00:00Z', 50, 'boxing', [], 'лапы, 6 раундов'),
  workout(3, '2026-10-01T15:00:00Z', 10, 'strength', [set('Тяга гантели', 26, 10)]),
  workout(4, '2026-10-02T15:00:00Z', 150, 'strength', [set('Присед', 90, 8)]),
  workout(5, '2026-10-03T08:00:00Z', 40, 'other', [], 'бег 5 км'),
]

function setup(user: User, goal: Goal = GOAL) {
  const onBook = vi.fn()
  const onStart = vi.fn()
  const fetchMock = mockApi({
    '/api/goal': goal,
    'PUT /api/goal': ({ body }: MockRequest) => ({ ...goal, goal: body.goal }),
    '/api/exercises': DICTIONARY,
    '/api/sessions/range': ({ url }: MockRequest) => (url.includes('start=2026-09-28&end=2026-10-04') ? WEEK : []),
    '/api/admin/bookings/monthly': [
      { booking_id: 1, slot_time: '2026-10-04T15:00:00', user_id: 21, first_name: 'Илья', username: null },
      { booking_id: 2, slot_time: '2026-10-04T16:00:00', user_id: 22, first_name: 'Макс', username: null },
      { booking_id: 3, slot_time: '2026-10-01T15:00:00', user_id: 21, first_name: 'Илья', username: null },
    ],
    '/api/bookings/my': [{ id: 7, user_id: 21, slot_time: '2026-10-04T15:00:00', status: 'active', created_at: NOW }],
  })
  render(<TrainTab user={user} live={null} version={0} onStart={onStart} onBook={onBook} />)
  return { fetchMock, onBook, onStart }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { vi.useRealTimers() })

const streak = () => screen.getByRole('region', { name: 'Серия' })
const day = (label: string) => screen.getByRole('button', { name: label })
const fill = (label: string) => day(label).querySelector('.hc-fill') as HTMLElement | null
const letters = (label: string) => day(label).querySelector('.hc-letters')!.textContent
const brief = () => document.querySelector('.hc-brief') as HTMLElement
const range = () => document.querySelector('.hc-range')!.textContent

describe('The streak and the goal of the week', () => {
  it('the streak in big cells, the best one, the week so far and what is left — on Sunday «сегодня»', async () => {
    setup(CLIENT)
    await waitFor(() => expect(within(streak()).getByText('лучшая')).toBeTruthy())
    expect(streak().querySelector('.hs-streak .sr-only')!.textContent).toBe('6')
    expect(within(streak()).getByText(/недель/)).toBeTruthy()
    expect(streak().querySelector('.hs-best .n')!.textContent).toBe('9')
    expect(screen.getByRole('button', { name: '3 из 4 на этой неделе — изменить цель' })).toBeTruthy()
    expect(streak().querySelector('.hs-left .sr-only')!.textContent).toBe('1')
    expect(within(streak()).getByText('осталось сегодня')).toBeTruthy()
  })

  it('more left than days left in the week: «уже не успеть» in grey, not «осталось сегодня 2»', async () => {
    setup(CLIENT, { ...GOAL, done: 2 })  // Sunday, 2 of 4: two days would be needed today
    expect(await screen.findByText('на этой неделе уже не успеть')).toBeTruthy()
    expect((streak().querySelector('.hs-left .hs-frac') as HTMLElement).style.color).toBe('var(--hint)')
  })

  it('a goal the server did not take goes back to what the server has', async () => {
    const fetchMock = setup(CLIENT).fetchMock
    const goal = await screen.findByRole('button', { name: /изменить цель/ })
    fireEvent.click(goal)
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('Load failed')))
    fireEvent.click(screen.getByRole('button', { name: 'Больше' }))
    expect(screen.getByLabelText('цель: 5')).toBeTruthy()
    await waitFor(() => expect(screen.getByLabelText('цель: 4')).toBeTruthy())
  })

  it('a reached goal: «цель выполнена» in green', async () => {
    setup(CLIENT, { ...GOAL, goal: 3 })
    expect(await screen.findByText('цель выполнена')).toBeTruthy()
    expect((streak().querySelector('.hs-left .hs-frac') as HTMLElement).style.color).toBe('var(--green)')
  })

  it('a tap on «3/4» opens the goal ±; every step is saved at once, 1 to 7', async () => {
    const { fetchMock } = setup(CLIENT)
    const goal = await screen.findByRole('button', { name: /изменить цель/ })
    expect(goal.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(goal)
    expect(within(streak()).getByText('тренировок в неделю · силовые и бокс')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Больше' }))
    await waitFor(() => expect(screen.getByLabelText('цель: 5')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Больше' }))
    fireEvent.click(screen.getByRole('button', { name: 'Больше' }))
    await waitFor(() => expect(screen.getByLabelText('цель: 7')).toBeTruthy())
    expect((screen.getByRole('button', { name: 'Больше' }) as HTMLButtonElement).disabled).toBe(true)
    expect(bodiesOf(fetchMock, 'PUT /api/goal')).toEqual([{ goal: 5 }, { goal: 6 }, { goal: 7 }])
  })
})

describe('The calendar', () => {
  it('a bar per day in the colour of its kind: strength as long as it lasted, boxing and other full', async () => {
    setup(TRAINER)
    await waitFor(() => expect(fill('понедельник, 28 сентября')).not.toBeNull())
    expect([...document.querySelectorAll('.hc-wd')].map(e => e.textContent)).toEqual(['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'])
    expect(fill('понедельник, 28 сентября')!.style.width).toBe('50%')  // 60 of 120 minutes
    expect(fill('четверг, 1 октября')!.style.width).toBe('20%')  // 10 minutes: never under a fifth
    expect(fill('пятница, 2 октября')!.style.width).toBe('100%')  // 150 minutes
    expect(fill('среда, 30 сентября')!.dataset.kind).toBe('boxing')
    expect(fill('среда, 30 сентября')!.style.width).toBe('100%')
    expect(fill('суббота, 3 октября')!.dataset.kind).toBe('other')
    expect(fill('вторник, 29 сентября')).toBeNull()
    expect(day('сегодня, 4 октября').getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.hc-legend')!.textContent).toBe('СиловаяБоксДругое')
  })

  it('the trainer sees the letters of the clients booked under the days', async () => {
    const { fetchMock } = setup(TRAINER)
    await waitFor(() => expect(letters('сегодня, 4 октября')).toBe('ИМ'))
    expect(letters('четверг, 1 октября')).toBe('И')
    expect(requests(fetchMock)).toContain('GET /api/admin/bookings/monthly?start=2026-09-27&end=2026-10-04')
  })

  it('a client: «О» under the day of their booking, «18:00 Олег» below', async () => {
    const { fetchMock } = setup(CLIENT)
    await waitFor(() => expect(letters('сегодня, 4 октября')).toBe('О'))
    expect(within(brief()).getByText('18:00')).toBeTruthy()
    expect(within(brief()).getByText('Олег')).toBeTruthy()
    expect(within(brief()).getByRole('button', { name: 'Записаться на этот день' })).toBeTruthy()
    expect(requests(fetchMock)).toContain('GET /api/bookings/my?include_past=true')
    expect(requests(fetchMock).some(r => r.includes('/api/admin/'))).toBe(false)
  })

  it('a tap shows the day below; a second tap opens the whole workout; «Закрыть»', async () => {
    setup(TRAINER)
    await waitFor(() => expect(fill('понедельник, 28 сентября')).not.toBeNull())
    fireEvent.click(day('понедельник, 28 сентября'))

    expect(within(brief()).getByText('Понедельник, 28 сентября')).toBeTruthy()
    expect(within(brief()).getByText('Силовая · Ноги')).toBeTruthy()
    expect(within(brief()).getByText('2 упражнения · 3 подхода · 1:00')).toBeTruthy()
    expect(within(brief()).getByRole('button', { name: /Открыть тренировку/ })).toBeTruthy()
    expect(within(brief()).queryByRole('button', { name: /Записать/ })).toBeNull()  // the past

    fireEvent.click(day('понедельник, 28 сентября'))
    const sheet = screen.getByRole('dialog', { name: 'Силовая · Ноги' })
    expect(within(sheet).getByText('28.09 · 1:00 · 3 подхода')).toBeTruthy()
    expect([...sheet.querySelectorAll('.hw-line')].map(l => l.textContent)).toEqual(['Присед100 × 6 ×2', 'Выпады24 × 10'])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Закрыть' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('boxing and other: their text, without the time', async () => {
    setup(TRAINER)
    await waitFor(() => expect(fill('среда, 30 сентября')).not.toBeNull())
    fireEvent.click(day('среда, 30 сентября'))
    expect(within(brief()).getByText('Бокс')).toBeTruthy()
    expect(within(brief()).getByText('лапы, 6 раундов')).toBeTruthy()
    fireEvent.click(within(brief()).getByRole('button', { name: /Открыть тренировку/ }))
    const sheet = screen.getByRole('dialog', { name: 'Бокс' })
    expect(within(sheet).getByText('30.09')).toBeTruthy()
    expect(within(sheet).getByText('лапы, 6 раундов')).toBeTruthy()
  })

  it('today and ahead: «Записать клиента на этот день»; empty days say what they are', async () => {
    const { onBook } = setup(TRAINER)
    await waitFor(() => expect(within(brief()).getByText('Илья')).toBeTruthy())
    expect([...brief().querySelectorAll('.hc-book')].map(b => b.textContent)).toEqual(['18:00Илья', '19:00Макс'])
    fireEvent.click(within(brief()).getByRole('button', { name: 'Записать клиента на этот день' }))
    expect(onBook).toHaveBeenCalledWith('2026-10-04')

    fireEvent.click(day('вторник, 29 сентября'))
    expect(within(brief()).getByText('Тренировки не было')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Следующая неделя' }))
    expect(within(brief()).getByText('Понедельник, 5 октября')).toBeTruthy()
    expect(within(brief()).getByText('Ничего не запланировано')).toBeTruthy()
  })

  it('Неделя | Месяц, ‹ › and a swipe go through weeks and months, each asking for its days', async () => {
    const { fetchMock } = setup(TRAINER)
    await waitFor(() => expect(range()).toBe('Эта неделя28.09 — 04.10'))

    fireEvent.click(screen.getByRole('button', { name: 'Следующая неделя' }))
    expect(range()).toBe('Следующая неделя05.10 — 11.10')
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/sessions/range?start=2026-10-05&end=2026-10-11'))

    // a swipe to the right: back a week
    const grid = document.querySelector('.hc-swipe') as HTMLElement
    fireEvent.pointerDown(grid, { clientX: 100, clientY: 300 })
    fireEvent.pointerUp(grid, { clientX: 220, clientY: 310 })
    expect(range()).toBe('Эта неделя28.09 — 04.10')

    fireEvent.click(screen.getByRole('radio', { name: 'Месяц' }))
    expect(range()).toBe('Октябрь 2026этот месяц')
    expect(document.querySelectorAll('.hc-day--month')).toHaveLength(35)
    expect(document.querySelectorAll('.hc-day.is-outside')).toHaveLength(4)  // 28–30.09 and 01.11
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/sessions/range?start=2026-09-28&end=2026-11-01'))

    fireEvent.click(screen.getByRole('button', { name: 'Прошлый месяц' }))
    expect(range()).toBe('Сентябрь 2026прошлое')
    expect(within(brief()).getByText('Вторник, 1 сентября')).toBeTruthy()
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/sessions/range?start=2026-08-31&end=2026-10-04'))

    fireEvent.click(screen.getByRole('radio', { name: 'Неделя' }))
    expect(range()).toBe('Эта неделя28.09 — 04.10')
  })

  it('«Начать» stays over the content', async () => {
    const { onStart } = setup(CLIENT)
    fireEvent.click(await screen.findByRole('button', { name: 'Начать' }))
    expect(onStart).toHaveBeenCalled()
  })
})


describe('the streak while loading', () => {
  it('is the same board with unlit cells, not «Загружаю»', () => {
    mockApi({ '/api/goal': () => new Promise(() => {}) })
    render(<TrainTab user={CLIENT} live={null} version={0} onStart={vi.fn()} onBook={vi.fn()} />)
    const board = screen.getByRole('region', { name: 'Серия' })
    expect(board.getAttribute('aria-busy')).toBe('true')
    expect(within(board).queryByText('Загружаю…')).toBeNull()
    within(board).getByText('на этой неделе')
    expect(board.querySelectorAll('.dg').length).toBe(5)
  })

  it('opened again, shows the last streak at once', async () => {
    const first = setup(CLIENT)
    await waitFor(() => expect(screen.getByRole('region', { name: 'Серия' }).getAttribute('aria-busy')).toBeNull())
    first.fetchMock.mockClear()
    cleanup()
    mockApi({ '/api/goal': () => new Promise(() => {}) })
    render(<TrainTab user={CLIENT} live={null} version={0} onStart={vi.fn()} onBook={vi.fn()} />)
    expect(screen.getByRole('region', { name: 'Серия' }).getAttribute('aria-busy')).toBeNull()
  })
})
