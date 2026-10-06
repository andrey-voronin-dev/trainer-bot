import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { answerConfirm, mockApi, requestedUrls, requests } from '../test/mockApi'
import ClientPortfolio from './ClientPortfolio'

const PREFIX = '/api/admin/clients/42'
const EXERCISE = 'Жим лёжа'

const period = (sessions: number, volume: number, weight: number) => ({
  sessions_count: sessions,
  total_volume: volume,
  top_exercises: [{ name: EXERCISE, max_weight: weight }],
  avg_bodyweight: null,
})

function mockClient() {
  return mockApi({
    [`${PREFIX}/profile`]: {
      id: 42, username: 'ivan', first_name: 'Иван', created_at: '2026-01-01T00:00:00',
      sessions_count: 4, last_session_at: '2026-09-20T10:00:00', current_weight: 80,
    },
    [`${PREFIX}/stats/week`]: {
      days: Array.from({ length: 7 }, (_, i) => ({ weekday: i, duration_min: 0, sessions_count: 0 })),
      total_volume_week: 0, total_sessions_week: 0, week_start_iso: '2026-09-21',
    },
    [`${PREFIX}/sessions`]: { sessions: [], has_more: false },
    [`${PREFIX}/stats/prs`]: [{ name: EXERCISE, max_weight: 90 }, { name: 'Присед', max_weight: 120 }],
    [`${PREFIX}/bodyweight`]: [{ id: 5, user_id: 42, weight_kg: 81, logged_at: '2026-09-20T08:00:00' }],
    [`${PREFIX}/bodyweight/5`]: null,
    [`${PREFIX}/bookings`]: [],
    [`${PREFIX}/stats/exercise/${encodeURIComponent(EXERCISE)}`]: {
      exercise_name: EXERCISE,
      data: [
        { date: '2026-09-10T10:00:00', max_weight: 80 },
        { date: '2026-09-20T10:00:00', max_weight: 90 },
      ],
    },
    [`${PREFIX}/stats/compare`]: { period1: period(3, 5400, 90), period2: period(1, 1600, 80) },
  })
}

describe('ClientPortfolio (trainer view of a client)', () => {
  it('opens the client progress chart when an exercise record is clicked', async () => {
    const fetchMock = mockClient()
    render(<ClientPortfolio clientId={42} clientName="Иван" onBack={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(EXERCISE) }))

    expect(await screen.findByText(`${EXERCISE} — прогресс`)).toBeTruthy()
    expect(requestedUrls(fetchMock)).toContain(`${PREFIX}/stats/exercise/${encodeURIComponent(EXERCISE)}`)
  })

  it("asks before deleting the client's body weight entry", async () => {
    const fetchMock = mockClient()
    render(<ClientPortfolio clientId={42} clientName="Иван" onBack={() => {}} />)
    const removeWeight = await screen.findByRole('button', { name: 'Удалить замер' })
    const deletes = () => requests(fetchMock).filter(r => r.startsWith('DELETE'))

    const confirm = answerConfirm(false)
    fireEvent.click(removeWeight)
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Удалить запись веса клиента 81 кг? Это нельзя отменить.'))
    expect(deletes()).toEqual([])

    answerConfirm(true)
    fireEvent.click(removeWeight)
    await waitFor(() => expect(deletes()).toEqual([`DELETE ${PREFIX}/bodyweight/5`]))
  })

  it('compares two periods of the client', async () => {
    const fetchMock = mockClient()
    render(<ClientPortfolio clientId={42} clientName="Иван" onBack={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Сравнить' }))

    const sessionsRow = (await screen.findByRole('cell', { name: 'Тренировок' })).closest('tr')!
    expect(within(sessionsRow).getAllByRole('cell').map(c => c.textContent)).toEqual(['Тренировок', '3', '1', '+2'])
    const compareUrl = requestedUrls(fetchMock).find(u => u.includes('/stats/compare'))
    expect(compareUrl).toMatch(new RegExp(`^${PREFIX}/stats/compare\\?p1_start=\\d{4}-\\d{2}-\\d{2}&p1_end=`))
  })
})
