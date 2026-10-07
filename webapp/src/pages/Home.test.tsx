import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { answerConfirm, mockApi, requests } from '../test/mockApi'
import Home from './Home'

function mockAthlete(extra: Record<string, unknown> = {}) {
  return mockApi({
    '/api/auth/me': {
      id: 1, username: null, first_name: 'Анна', created_at: '2026-01-01T00:00:00',
      is_admin: false, favorite_exercises: [],
    },
    '/api/sessions': { sessions: [], has_more: false },
    '/api/live': null,
    '/api/bodyweight': [{ id: 5, user_id: 1, weight_kg: 70.5, logged_at: '2026-09-20T08:00:00' }],
    '/api/stats/prs': [],
    '/api/stats/week': {
      days: Array.from({ length: 7 }, (_, i) => ({ weekday: i, duration_min: 0, sessions_count: 0 })),
      total_volume_week: 0, total_sessions_week: 0, week_start_iso: '2026-09-28',
    },
    '/api/bookings/my': [],
    '/api/bookings/availability': { date: '2026-10-04', booked_slots: [], working_hours_start: 5, working_hours_end: 19 },
    '/api/plans': [{ id: 3, user_id: 1, name: 'Ноги', created_at: '2026-09-01T00:00:00', exercises: ['Присед'], last_done: null }],
    '/api/templates': [{ id: 3, user_id: 1, name: 'Ноги', created_at: '2026-09-01T00:00:00', exercises: [] }],
    '/api/bodyweight/5': null,
    '/api/goal': { goal: 3, done: 1, streak: 2, best: 5, week_start: '2026-09-28' },
    '/api/sessions/range': [],
    '/api/exercises': { format: 'trena-exercises', version: 1, groups: [], exercises: [] },
    ...extra,
  })
}

const deletes = (fetchMock: ReturnType<typeof mockApi>) => requests(fetchMock).filter(r => r.startsWith('DELETE'))

describe('Home deletions ask first', () => {
  it('asks before deleting a body weight entry', async () => {
    const fetchMock = mockAthlete()
    render(<Home />)
    fireEvent.click(await screen.findByRole('button', { name: 'вес' }))
    fireEvent.click(await screen.findByRole('button', { name: /70\.5/ }))  // the entry in «История»
    const removeWeight = await screen.findByRole('button', { name: 'Удалить замер' })

    const confirm = answerConfirm(false)
    fireEvent.click(removeWeight)
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Удалить запись веса 70.5 кг? Это нельзя отменить.'))
    expect(deletes(fetchMock)).toEqual([])

    answerConfirm(true)
    fireEvent.click(removeWeight)
    await waitFor(() => expect(deletes(fetchMock)).toEqual(['DELETE /api/bodyweight/5']))
  })
})

describe('Home: workout in progress', () => {
  it('has no panel of templates or plans: plans live in «С чего начать» only', async () => {
    const fetchMock = mockAthlete()
    render(<Home />)
    await screen.findByRole('button', { name: 'Начать' })

    expect(screen.queryByText(/шаблон/i)).toBeNull()
    expect(screen.queryByText('Ноги')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Старт' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Создать/ })).toBeNull()
    expect(requests(fetchMock).filter(r => r.includes('/api/templates') || r.includes('/api/plans'))).toEqual([])
  })

  it('offers «Начать» when nothing is running; the next plan is chosen there', async () => {
    mockAthlete()
    render(<Home />)
    fireEvent.click(await screen.findByRole('button', { name: 'Начать' }))
    // one screen: «Силовая» is chosen by default, and so is the next plan
    expect(await screen.findByLabelText('Выбрано: Ноги')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Силовая' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { name: 'Начать' })).toBeTruthy()
  })

  it('boxing is a kind inside «Начать», no separate button', async () => {
    mockAthlete()
    render(<Home />)
    fireEvent.click(await screen.findByRole('button', { name: 'Начать' }))
    fireEvent.click(await screen.findByRole('radio', { name: 'Бокс' }))
    expect(screen.queryByRole('button', { name: /Записать бокс/ })).toBeNull()
    expect(screen.getByLabelText('Что делали')).toBeTruthy()
  })

  it('offers to continue a running workout with its start time (Moscow) and opens it', async () => {
    mockAthlete({
      '/api/live': {
        joint_id: null, started_at: '2026-10-04T15:32:00Z',
        sessions: [{
          session_id: 41, user: { id: 1, first_name: 'Анна' },
          exercises: [{ exercise: 'Присед', order: 1, effort: null, note: null, last: null, sets: [] }],
        }],
      },
      '/api/exercises': { format: 'trena-exercises', version: 1, groups: [], exercises: [] },
    })
    render(<Home />)
    fireEvent.click(await screen.findByRole('button', { name: 'Продолжить, начата 18:32' }))
    expect(await screen.findByRole('button', { name: /^Записать подход/ })).toBeTruthy()
    expect(document.querySelector('.lb-ex')!.textContent).toBe('Присед')
  })

  it('«Продолжить» opens at once, without waiting for the server; its newer copy replaces the screen', async () => {
    const running = (exercise: string) => ({
      joint_id: null, started_at: '2026-10-04T15:32:00Z',
      sessions: [{
        session_id: 41, user: { id: 1, first_name: 'Анна' },
        exercises: [{ exercise, order: 1, effort: null, note: null, last: null, sets: [] }],
      }],
    })
    let answer: (value: unknown) => void = () => {}
    let calls = 0
    mockAthlete({
      '/api/live': () => {
        calls += 1
        if (calls === 1) return running('Присед')
        return new Promise(resolve => { answer = resolve })  // the server is slow now
      },
    })
    render(<Home />)
    fireEvent.click(await screen.findByRole('button', { name: /^Продолжить/ }))

    expect(screen.getByRole('button', { name: /^Записать подход/ })).toBeTruthy()  // no wait
    expect(document.querySelector('.lb-ex')!.textContent).toBe('Присед')

    answer(running('Жим лёжа'))  // changed on another device meanwhile
    await waitFor(() => expect(document.querySelector('.lb-ex')!.textContent).toBe('Жим лёжа'))
  })
})
