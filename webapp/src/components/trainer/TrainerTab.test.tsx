import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientOverview } from '../../api/types'
import { bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import TrainerTab from './TrainerTab'

const NOW = '2026-10-04T09:00:00Z'  // Sunday, 12:00 in Moscow
const ME = 900

const goal = (g: number, done: number, streak: number) => ({ goal: g, done, streak, best: streak, week_start: '2026-09-28' })
const CLIENTS: ClientOverview[] = [
  {
    id: 21, first_name: 'Илья', username: null, weight_kg: 82, weight_date: '2026-10-04', weight_avg7: 82.1, weight_week: -0.3,
    last_workout: { date: '2026-10-01', kind: 'strength', notes: null, exercises: ['Присед', 'Выпады'] }, goal: goal(3, 2, 4),
  },
  {
    id: 22, first_name: 'Макс', username: null, weight_kg: 63.5, weight_date: '2026-10-02', weight_avg7: 63.5, weight_week: null,
    last_workout: { date: '2026-10-02', kind: 'boxing', notes: 'лапы', exercises: [] }, goal: goal(2, 1, 1),
  },
  {
    id: 23, first_name: 'Артём', username: null, weight_kg: 74.4, weight_date: '2026-10-03', weight_avg7: 74.4, weight_week: 0.1,
    last_workout: null, goal: goal(2, 0, 0),
  },
]
const DICTIONARY = {
  format: 'trena-exercises', version: 1, groups: ['ноги'],
  exercises: [{ name: 'Присед', group: 'ноги', synonyms: [], custom: false }, { name: 'Выпады', group: 'ноги', synonyms: [], custom: false }],
}
const BOOKINGS = [
  { booking_id: 1, slot_time: '2026-10-04T15:00:00', user_id: 21, first_name: 'Илья', username: null },
  { booking_id: 2, slot_time: '2026-10-04T16:00:00', user_id: 22, first_name: 'Макс', username: null },
  { booking_id: 3, slot_time: '2026-10-07T16:00:00', user_id: 21, first_name: 'Илья', username: null },
]

function setup(bookDay: string | null = null, onStartWith = vi.fn()) {
  const fetchMock = mockApi({
    '/api/admin/clients': CLIENTS,
    '/api/admin/users': [
      { id: ME, first_name: 'Тренер', username: null, last_done: '2026-10-03' },
      { id: 21, first_name: 'Илья', username: null, last_done: '2026-10-01' },
      { id: 22, first_name: 'Макс', username: null, last_done: '2026-10-02' },
      { id: 23, first_name: 'Артём', username: null, last_done: null },
    ],
    '/api/exercises': DICTIONARY,
    'PUT /api/admin/clients/21/goal': ({ body }: MockRequest) => goal(body.goal, 2, 4),
    '/api/admin/clients/21/sessions': {
      sessions: [{
        id: 70, user_id: 21, started_at: '2026-10-01T15:00:00', finished_at: '2026-10-01T16:00:00', notes: null, kind: 'strength',
        exercises: [{ exercise: 'Присед', order: 1, effort: null, note: null }],
        sets: [{ id: 1, exercise: 'Присед', set_no: 1, weight_kg: 100, per_side: false, reps: 5, side: null, warmup: false, rpe: null, client_uid: 'a' }],
      }],
      has_more: false,
    },
    '/api/admin/clients/21/bookings': [{ id: 3, user_id: 21, slot_time: '2026-10-07T16:00:00', status: 'active', created_at: NOW }],
    '/api/admin/clients/21/stats/prs': [],
    '/api/admin/clients/21/bodyweight': [],
    '/api/admin/bookings/monthly': BOOKINGS,
    '/api/bookings/availability': { date: '2026-10-04', booked_slots: [], working_hours_start: 7, working_hours_end: 20 },
    'POST /api/admin/bookings': ({ body }: MockRequest) => ({ id: 9, user_id: body.user_id, slot_time: body.slot_time, status: 'active', created_at: NOW }),
    'DELETE /api/admin/bookings/1': null,
  })
  render(<TrainerTab meId={ME} bookDay={bookDay} onStartWith={onStartWith} />)
  return fetchMock
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { vi.useRealTimers() })

const card = (name: string) => screen.getByRole('region', { name })

describe('«Тренер» → «Клиенты»', () => {
  it('each client: weight, its weekly change, the last workout, the goal with the streak', async () => {
    setup()
    await waitFor(() => expect(card('Илья')).toBeTruthy())
    expect(screen.getAllByRole('region').map(r => r.getAttribute('aria-label'))).toEqual(['Илья', 'Макс', 'Артём'])
    const ilya = card('Илья')
    expect([...ilya.querySelectorAll('.tc-stat')].map(s => s.textContent)).toEqual(['82.0вес', '-0.3за неделю'])
    expect((ilya.querySelectorAll('.tc-stat .n')[1] as HTMLElement).style.color).toBe('var(--green)')
    expect(within(ilya).getByText('Последняя: 01.10 · Ноги')).toBeTruthy()
    expect(within(ilya).getByText('серия 4 недели · на этой неделе 2')).toBeTruthy()
    expect(within(card('Макс')).getByText('Последняя: 02.10 · Бокс')).toBeTruthy()
    expect([...card('Макс').querySelectorAll('.tc-stat')].map(s => s.textContent)).toEqual(['63.5вес', '—за неделю'])
    expect(card('Артём').querySelector('.tc-plus')!.textContent).toBe('+')  // DSEG has no «+»
  })

  it('the goal ± is saved for that client', async () => {
    const fetchMock = setup()
    await waitFor(() => expect(card('Илья')).toBeTruthy())
    fireEvent.click(within(card('Илья')).getByRole('button', { name: 'Цель больше' }))
    await waitFor(() => expect(within(card('Илья')).getByLabelText('цель: 4')).toBeTruthy())
    expect(bodiesOf(fetchMock, 'PUT /api/admin/clients/21/goal')).toEqual([{ goal: 4 }])
  })

  it('a client’s card: the streak and the week, weight, workouts, bookings; statistics and weight of the client', async () => {
    const fetchMock = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть: Илья' }))

    expect(screen.getByRole('heading', { name: 'Илья' })).toBeTruthy()
    const top = screen.getByRole('region', { name: 'Неделя и вес' })
    expect(within(top).getByText('недели подряд')).toBeTruthy()
    expect(within(top).getByText('кг · 04.10')).toBeTruthy()
    const workouts = screen.getByRole('region', { name: 'Тренировки' })
    expect(await within(workouts).findByText('Ноги')).toBeTruthy()
    expect(await within(screen.getByRole('region', { name: 'Записи' })).findByText('ср, 7 октября')).toBeTruthy()

    fireEvent.click(within(workouts).getByRole('button', { name: /01\.10/ }))
    const sheet = screen.getByRole('dialog', { name: 'Силовая · Ноги' })
    expect(within(sheet).getByText('Присед')).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Закрыть' }))

    fireEvent.click(screen.getByRole('button', { name: 'Статистика' }))
    expect(screen.getByRole('heading', { name: 'Илья · статистика' })).toBeTruthy()
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/admin/clients/21/stats/prs'))
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    fireEvent.click(screen.getByRole('button', { name: 'Вес' }))
    expect(screen.getByRole('heading', { name: 'Илья · вес' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Записать вес' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    fireEvent.click(screen.getByRole('button', { name: 'Назад к клиентам' }))
    expect(card('Макс')).toBeTruthy()
  })
})

describe('A client’s card: do something with the client, not only look', () => {
  it('«Начать тренировку» opens the start with this client', async () => {
    const onStartWith = vi.fn()
    setup(null, onStartWith)
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть: Илья' }))
    fireEvent.click(screen.getByRole('button', { name: 'Начать тренировку' }))
    expect(onStartWith).toHaveBeenCalledWith(21)
  })

  it('«Записать»: the schedule, a free hour books this client at once, without asking whom', async () => {
    const fetchMock = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть: Илья' }))
    fireEvent.click(screen.getByRole('button', { name: 'Записать' }))

    expect(screen.getByText('Записываю: Илья — выбери час')).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('button', { name: 'записать: Илья, 20:00' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'записать: Илья, 20:00' }))
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/admin/bookings')).toEqual([{ user_id: 21, slot_time: '2026-10-04T17:00:00Z' }]))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(screen.queryByText(/Записываю/)).toBeNull())  // one booking, then the usual schedule
  })
})

describe('«Тренер» → «Расписание»', () => {
  const slot = (name: string | RegExp) => screen.getByRole('button', { name })

  it('days with the letters of who is booked; the hours of the day, booked ones with the name', async () => {
    setup()
    fireEvent.click(await screen.findByRole('radio', { name: 'Расписание' }))
    await waitFor(() => expect(slot('18:00 — Илья, отменить запись')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'сегодня, 4 октября' }).querySelector('.ds-letters')!.textContent).toBe('ИМ')
    expect(screen.getByRole('button', { name: 'среда, 7 октября' }).querySelector('.ds-letters')!.textContent).toBe('И')
    expect(screen.getAllByRole('button', { name: /записать клиента на|отменить запись/ })).toHaveLength(13)  // 10:00–22:00
    expect((slot('записать клиента на 11:00') as HTMLButtonElement).disabled).toBe(true)  // gone already
    expect((slot('записать клиента на 13:00') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a free hour asks at once whom to book; a booked one offers to cancel', async () => {
    const fetchMock = setup()
    fireEvent.click(await screen.findByRole('radio', { name: 'Расписание' }))
    await waitFor(() => expect(slot('18:00 — Илья, отменить запись')).toBeTruthy())

    fireEvent.click(slot('записать клиента на 20:00'))
    const pick = screen.getByRole('dialog', { name: 'Кого записать на 20:00' })
    expect(within(pick).getByRole('button', { name: /^Артём/ }).textContent).toBe('Артёмтренировок не было')
    fireEvent.click(within(pick).getByRole('button', { name: /^Макс/ }))
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/admin/bookings')).toEqual([{ user_id: 22, slot_time: '2026-10-04T17:00:00Z' }]))

    fireEvent.click(slot('18:00 — Илья, отменить запись'))
    const ask = screen.getByRole('dialog', { name: 'Отменить запись?' })
    expect(within(ask).getByText('Илья · 18:00, сегодня, 4 октября')).toBeTruthy()
    fireEvent.click(within(ask).getByRole('button', { name: 'Отменить запись' }))
    await waitFor(() => expect(requests(fetchMock)).toContain('DELETE /api/admin/bookings/1'))
  })

  it('«Записать клиента на этот день» from home opens the schedule of that day', async () => {
    setup('2026-10-07')
    await waitFor(() => expect(screen.getByRole('button', { name: 'среда, 7 октября' }).getAttribute('aria-pressed')).toBe('true'))
    expect(screen.getByText('Среда, 7 октября')).toBeTruthy()
    await waitFor(() => expect(slot('19:00 — Илья, отменить запись')).toBeTruthy())
  })
})
