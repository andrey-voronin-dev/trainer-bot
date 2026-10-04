import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import NoteWorkout from './NoteWorkout'

const TRAINER = { id: 900, first_name: 'Андрей' }
const CLIENT = { id: 5, first_name: 'Иван' }

/** The server's answer: one finished session per participant. */
const saveNote = ({ body }: MockRequest) => (body.participants as number[]).map((user_id, i) => ({
  id: 70 + i, user_id, started_at: '2026-10-04T15:00:00', finished_at: '2026-10-04T15:00:00',
  notes: body.notes, kind: body.kind, exercises: [], sets: [],
}))

function setup(me: typeof TRAINER, isTrainer: boolean) {
  const fetchMock = mockApi({
    '/api/admin/users': [{ id: 900, first_name: 'Андрей', username: null }, { id: 5, first_name: 'Иван', username: 'ivan' }],
    'POST /api/sessions/note': saveNote,
  })
  const onSaved = vi.fn()
  render(<NoteWorkout me={me} isTrainer={isTrainer} onSaved={onSaved} onClose={() => {}} />)
  return { fetchMock, onSaved }
}

describe('«Записать бокс / другое»', () => {
  it('the trainer saves boxing for himself and a client', async () => {
    const { fetchMock, onSaved } = setup(TRAINER, true)

    fireEvent.click(await screen.findByRole('button', { name: 'Иван' }))
    expect(screen.getByRole('radio', { name: '🥊 Бокс' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.change(screen.getByLabelText('Что делали'), { target: { value: '  3 раунда на мешке\nспарринг  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/sessions/note')).toEqual([
      { participants: [900, 5], kind: 'boxing', notes: '3 раунда на мешке\nспарринг' },
    ])
    expect(onSaved.mock.calls[0][0].map((s: { user_id: number }) => s.user_id)).toEqual([900, 5])
  })

  it('a client records «Другое» only for themselves; an empty text is not saved', async () => {
    const { fetchMock, onSaved } = setup(CLIENT, false)
    expect(screen.queryByText('Кто тренировался')).toBeNull()
    const save = screen.getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement

    fireEvent.click(screen.getByRole('radio', { name: '📝 Другое' }))
    fireEvent.change(screen.getByLabelText('Что делали'), { target: { value: '   ' } })
    expect(save.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Что делали'), { target: { value: 'йога 40 минут' } })
    fireEvent.click(save)

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/sessions/note')).toEqual([{ participants: [5], kind: 'other', notes: 'йога 40 минут' }])
    expect(requests(fetchMock)).not.toContain('GET /api/admin/users')
  })
})
