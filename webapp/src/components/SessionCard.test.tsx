import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { WorkoutSession } from '../api/types'
import { answerConfirm, mockApi, requests } from '../test/mockApi'
import SessionCard from './SessionCard'

const session: WorkoutSession = {
  id: 7,
  user_id: 1,
  started_at: '2026-09-20T10:00:00',
  finished_at: '2026-09-20T11:00:00',
  notes: 'Ноги',
  exercises: [{ id: 70, name: 'Присед', sets: 5, reps: 5, weight_kg: 100, order: 0 }],
}

function renderEditing() {
  const fetchMock = mockApi({ '/api/sessions/7': null, '/api/sessions/7/exercises/70': null })
  const onDeleted = vi.fn()
  render(<SessionCard session={session} onDeleted={onDeleted} onUpdated={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: '✏' }))
  return { fetchMock, onDeleted }
}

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

  it('asks before deleting an exercise of a saved workout', async () => {
    const { fetchMock } = renderEditing()
    const confirm = answerConfirm(false)
    const crosses = screen.getAllByRole('button', { name: '✕' })  // the first ✕ closes the editor
    const removeExercise = crosses[crosses.length - 1]

    fireEvent.click(removeExercise)
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Удалить упражнение «Присед»? Это нельзя отменить.'))
    expect(requests(fetchMock)).toEqual([])

    answerConfirm(true)
    fireEvent.click(removeExercise)
    await waitFor(() => expect(requests(fetchMock)).toEqual(['DELETE /api/sessions/7/exercises/70']))
  })
})
