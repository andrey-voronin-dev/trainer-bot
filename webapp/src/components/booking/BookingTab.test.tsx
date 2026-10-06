import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerConfirm, bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import BookingTab from './BookingTab'

const NOW = '2026-10-04T09:00:00Z'  // 12:00 in Moscow

function setup(post: unknown = ({ body }: MockRequest) => ({ id: 9, user_id: 21, slot_time: body.slot_time.replace('Z', ''), status: 'active', created_at: NOW })) {
  const fetchMock = mockApi({
    '/api/bookings/availability': ({ url }: MockRequest) => ({
      date: /date=([\d-]+)/.exec(url)![1],
      booked_slots: url.includes('2026-10-04') ? ['2026-10-04T12:00:00', '2026-10-04T15:00:00'] : [],
      working_hours_start: 7,
      working_hours_end: 20,
    }),
    '/api/bookings/my': [{ id: 5, user_id: 21, slot_time: '2026-10-04T15:00:00', status: 'active', created_at: NOW }],
    'POST /api/bookings': post,
    'DELETE /api/bookings/5': null,
  })
  render(<BookingTab trainerName="Олег" />)
  return fetchMock
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { vi.useRealTimers() })

const slot = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('«Запись» of a client', () => {
  it('to whom, the day, hours: taken ones crossed out, yours marked, gone ones off', async () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Запись к Олегу' })).toBeTruthy()
    expect(screen.getByText('время московское')).toBeTruthy()
    await waitFor(() => expect(slot('18:00 — твоя запись')).toBeTruthy())
    expect(slot('18:00 — твоя запись').disabled).toBe(true)
    expect(slot('15:00 — занято').disabled).toBe(true)
    expect(slot('11:00').disabled).toBe(true)  // gone already
    expect(slot('16:00').disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Записаться' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(screen.getByRole('region', { name: 'Мои записи' })).getByText('вс, 4 октября')).toBeTruthy()
  })

  it('an hour chosen, «Записаться» books it', async () => {
    const fetchMock = setup()
    await waitFor(() => expect(slot('16:00')).toBeTruthy())
    fireEvent.click(slot('16:00'))
    expect(slot('16:00').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Записаться' }))
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/bookings')).toEqual([{ slot_time: '2026-10-04T13:00:00Z' }]))
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Мои записи' })).getAllByText('вс, 4 октября')).toHaveLength(2))
  })

  it('taken a moment ago: says so; another day; «Отменить» asks first', async () => {
    const fetchMock = setup(() => new Response('taken', { status: 409 }))
    await waitFor(() => expect(slot('16:00')).toBeTruthy())
    fireEvent.click(slot('16:00'))
    fireEvent.click(screen.getByRole('button', { name: 'Записаться' }))
    expect(await screen.findByText('Это время только что заняли — выбери другое')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'понедельник, 5 октября' }))
    expect(screen.getByText('Понедельник, 5 октября')).toBeTruthy()
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/bookings/availability?date=2026-10-05'))

    const confirm = answerConfirm(true)
    fireEvent.click(within(screen.getByRole('region', { name: 'Мои записи' })).getByRole('button', { name: 'Отменить' }))
    await waitFor(() => expect(requests(fetchMock)).toContain('DELETE /api/bookings/5'))
    expect(confirm).toHaveBeenCalledWith('Отменить запись на вс, 4 октября, 18:00?')
  })
})
