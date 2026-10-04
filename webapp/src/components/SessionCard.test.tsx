import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { WorkoutSession, WorkoutSet } from '../api/types'
import { answerConfirm, bodiesOf, mockApi, requests } from '../test/mockApi'
import SessionCard from './SessionCard'

const set = (id: number, set_no: number, fields: Partial<WorkoutSet> = {}): WorkoutSet => ({
  id, exercise: 'Присед', set_no, weight_kg: 100, per_side: false, reps: 5, side: null, warmup: false,
  rpe: null, client_uid: `uid-${id}`, ...fields,
})

const session: WorkoutSession = {
  id: 7,
  user_id: 1,
  started_at: '2026-09-20T10:00:00',
  finished_at: '2026-09-20T11:00:00',
  notes: 'Ноги',
  kind: 'strength',
  exercises: [
    { exercise: 'Присед', order: 1, effort: 'assisted', note: null },
    { exercise: 'Жим ногами', order: 2, effort: null, note: 'стопы выше' },
  ],
  sets: [
    set(70, 1, { weight_kg: 60, warmup: true }),
    set(71, 2), set(72, 3), set(73, 4),
    set(80, 1, { exercise: 'Жим ногами', weight_kg: 50, per_side: true, reps: 10, side: 'R' }),
    set(81, 2, { exercise: 'Жим ногами', weight_kg: 50, per_side: true, reps: 10, side: 'L' }),
  ],
}

function renderEditing() {
  const fetchMock = mockApi({
    '/api/sessions/7': session,
    '/api/live/sets/71': null,
    '/api/live/sets/72': null,
  })
  const onDeleted = vi.fn()
  const onUpdated = vi.fn()
  render(<SessionCard session={session} onDeleted={onDeleted} onUpdated={onUpdated} />)
  fireEvent.click(screen.getByRole('button', { name: 'Изменить' }))
  return { fetchMock, onDeleted, onUpdated }
}

describe('SessionCard shows a workout set by set', () => {
  it('lists the sets of each exercise and counts the volume without warm-ups, per side ×2', () => {
    mockApi({})
    render(<SessionCard session={session} onDeleted={() => {}} onUpdated={() => {}} />)

    expect(screen.getByText('р 60×5, 100×5 ×3')).toBeTruthy()
    expect(screen.getByText('50/ст×10 П, 50/ст×10 Л')).toBeTruthy()
    expect(screen.getByText('с помощью')).toBeTruthy()
    expect(screen.getByText('стопы выше')).toBeTruthy()
    // 3 × 100 × 5 + 2 × (50 × 2) × 10; the 60 kg warm-up does not count
    expect(screen.getByText('3 500 кг')).toBeTruthy()
  })

  it('saves an edited set through the live API', async () => {
    const { fetchMock, onUpdated } = renderEditing()

    fireEvent.change(screen.getByLabelText('Присед, подход 2: вес'), { target: { value: '102,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(onUpdated).toHaveBeenCalled())
    expect(requests(fetchMock)).toEqual(['PATCH /api/sessions/7', 'PATCH /api/live/sets/71'])
    expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/71')).toEqual([{ weight_kg: 102.5, reps: 5 }])
  })
})

describe('SessionCard: boxing and other note workouts', () => {
  it('shows «Бокс — <текст>» instead of sets and volume', () => {
    mockApi({})
    const boxing: WorkoutSession = {
      ...session, id: 8, kind: 'boxing', notes: '3 раунда на мешке', finished_at: session.started_at, exercises: [], sets: [],
    }
    render(<SessionCard session={boxing} onDeleted={() => {}} onUpdated={() => {}} />)

    expect(screen.getByText('Бокс — 3 раунда на мешке')).toBeTruthy()
    expect(screen.queryByText('Объём')).toBeNull()
    expect(screen.queryByText('Подходов нет')).toBeNull()
    expect(screen.queryByText(/мин$/)).toBeNull()  // saved at once: no duration to show
  })
})

describe('SessionCard deletion asks first', () => {
  it('keeps the workout when the user declines', async () => {
    const { fetchMock, onDeleted } = renderEditing()
    const confirm = answerConfirm(false)

    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }))

    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(confirm.mock.calls[0][0]).toMatch(/^Удалить тренировку от /)
    expect(requests(fetchMock)).toEqual([])
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('deletes the workout after confirmation', async () => {
    const { fetchMock, onDeleted } = renderEditing()
    answerConfirm(true)

    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }))

    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(requests(fetchMock)).toEqual(['DELETE /api/sessions/7'])
  })

  it('asks before deleting a set of a saved workout', async () => {
    const { fetchMock } = renderEditing()
    const confirm = answerConfirm(false)
    const removeSet = screen.getByRole('button', { name: 'Удалить: Присед, подход 3' })

    fireEvent.click(removeSet)
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Удалить подход «Присед» 100×5? Это нельзя отменить.'))
    expect(requests(fetchMock)).toEqual([])

    answerConfirm(true)
    fireEvent.click(removeSet)
    await waitFor(() => expect(requests(fetchMock)).toEqual(['DELETE /api/live/sets/72']))
    expect(screen.queryByRole('button', { name: 'Удалить: Присед, подход 4' })).toBeNull()
  })
})
