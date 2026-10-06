import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BodyWeightEntry } from '../../api/types'
import { answerConfirm, bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import WeightView from './WeightView'

const NOW = '2026-10-04T12:00:00Z'
let id = 0
const at = (day: string, kg: number): BodyWeightEntry => ({ id: ++id, user_id: 1, weight_kg: kg, logged_at: `${day}T06:00:00` })
const ENTRIES = [
  at('2026-09-22', 77.8), at('2026-09-24', 77.9), at('2026-09-26', 77.9),
  at('2026-09-28', 77.8), at('2026-09-30', 77.9), at('2026-10-03', 78.0), at('2026-10-04', 78.2),
]

function setup(prefix = '/api', canAdd = true) {
  const fetchMock = mockApi({
    [`${prefix}/bodyweight`]: ENTRIES,
    'POST /api/bodyweight': ({ body }: MockRequest) => ({ id: 99, user_id: 1, weight_kg: body.weight_kg, logged_at: '2026-10-04T11:00:00' }),
    [`DELETE ${prefix}/bodyweight/${ENTRIES[6].id}`]: null,
  })
  const onChanged = vi.fn()
  render(<WeightView apiPrefix={prefix} title="Вес" canAdd={canAdd} onChanged={onChanged} />)
  return { fetchMock, onChanged }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { vi.useRealTimers() })

const top = () => screen.getByRole('region', { name: 'Вес' })
const rows = () => within(screen.getByRole('region', { name: 'История' })).getAllByRole('button')

describe('Weight: the last entry, the mean of 7 days and its weekly change, history', () => {
  it('big numbers with their captions and a light per measure', async () => {
    setup()
    await waitFor(() => expect(within(top()).getByText('кг · 04.10')).toBeTruthy())
    const labels = [...top().querySelectorAll('.sr-only')].map(e => e.textContent)
    expect(labels).toEqual(['78,2 кг', '78', '+0,1'])  // 77.97 → 78.0 now, 77.87 → 77.9 a week ago
    expect(within(top()).getByText('среднее за 7 дней')).toBeTruthy()
    expect(within(top()).getByText('за неделю')).toBeTruthy()
    const chart = within(top()).getByRole('img')
    expect([...chart.querySelectorAll('text')].map(t => t.textContent)).toEqual(['22.09', '04.10'])
    expect(chart.querySelectorAll('polygon')).toHaveLength(7 * 14)
    expect(rows().map(r => r.textContent)).toEqual([
      'Вс, 04.1078.2', 'Сб, 03.1078.0', 'Ср, 30.0977.9', 'Пн, 28.0977.8', 'Сб, 26.0977.9', 'Чт, 24.0977.9', 'Вт, 22.0977.8',
    ])
  })

  it('«Записать вес»: a number with a comma, saved and shown at once', async () => {
    const { fetchMock, onChanged } = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Записать вес' }))
    const sheet = screen.getByRole('dialog', { name: 'Записать вес' })
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Вес, кг' }), { target: { value: '78,4' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/bodyweight')).toEqual([{ weight_kg: 78.4 }]))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(rows()[0].textContent).toBe('Вс, 04.1078.4')
    expect(onChanged).toHaveBeenCalled()
  })

  it('the trainer sees a client’s weight: no «Записать вес»; a wrong entry is deleted after asking', async () => {
    const prefix = '/api/admin/clients/5'
    const { fetchMock } = setup(prefix, false)
    await waitFor(() => expect(rows()).toHaveLength(7))
    expect(screen.queryByRole('button', { name: 'Записать вес' })).toBeNull()

    fireEvent.click(rows()[0])
    const confirm = answerConfirm(true)
    fireEvent.click(within(screen.getByRole('dialog', { name: '78,2 кг' })).getByRole('button', { name: 'Удалить замер' }))
    await waitFor(() => expect(requests(fetchMock)).toContain(`DELETE ${prefix}/bodyweight/${ENTRIES[6].id}`))
    expect(confirm).toHaveBeenCalledWith('Удалить запись веса 78.2 кг? Это нельзя отменить.')
    await waitFor(() => expect(rows()).toHaveLength(6))
  })
})
