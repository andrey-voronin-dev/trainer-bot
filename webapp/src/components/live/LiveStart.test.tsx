import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LiveWorkout, WorkoutSession, WorkoutTemplate } from '../../api/types'
import { bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import LiveStart from './LiveStart'

const ME = { id: 900, first_name: 'Тренер' }

const finished = (id: number, user_id: number, notes: string | null, names: string[]): WorkoutSession => ({
  id, user_id, started_at: '2026-09-25T15:00:00', finished_at: '2026-09-25T16:00:00', notes, kind: 'strength',
  exercises: names.map((exercise, i) => ({ exercise, order: i + 1, effort: null, note: null })),
  sets: [],
})

const TEMPLATE: WorkoutTemplate = {
  id: 3, user_id: 900, name: 'Ноги', created_at: '2026-09-01T00:00:00',
  exercises: [{ id: 1, name: 'Присед', sets: 5, reps: 5, weight_kg: 100, order: 0 }],
}

const STARTED: LiveWorkout = { joint_id: null, started_at: '2026-10-04T15:32:00Z', sessions: [] }

/** The server's answer to a note workout: one finished session per participant. */
const saveNote = ({ body }: MockRequest) => (body.participants as number[]).map((user_id, i) => ({
  id: 70 + i, user_id, started_at: '2026-10-04T15:00:00', finished_at: '2026-10-04T15:00:00',
  notes: body.notes, kind: body.kind, exercises: [], sets: [],
}))

function setup(isTrainer: boolean, presetTemplate: WorkoutTemplate | null = null) {
  const fetchMock = mockApi({
    '/api/admin/users': [{ id: 900, first_name: 'Тренер', username: null }, { id: 5, first_name: 'Иван', username: 'ivan' }],
    '/api/sessions': { sessions: [finished(7, 900, 'Руки', ['Бицепс', 'Трицепс'])], has_more: false },
    '/api/admin/clients/5/sessions': { sessions: [finished(8, 5, null, ['Присед', 'Жим ногами', 'Выпады'])], has_more: false },
    '/api/templates': [TEMPLATE],
    'POST /api/live': STARTED,
    'POST /api/sessions/note': saveNote,
  })
  const onStarted = vi.fn()
  const onNoteSaved = vi.fn()
  render(
    <LiveStart
      me={ME} isTrainer={isTrainer} presetTemplate={presetTemplate}
      onStarted={onStarted} onNoteSaved={onNoteSaved} onClose={() => {}}
    />,
  )
  return { fetchMock, onStarted, onNoteSaved }
}

const kind = (name: string) => screen.getByRole('radio', { name })

describe('Start of a workout', () => {
  it('the trainer picks who trains, then starts from a previous workout of a participant', async () => {
    const { fetchMock, onStarted } = setup(true)
    expect(screen.getByRole('button', { name: 'Я' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(await screen.findByRole('button', { name: 'Иван' }))
    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }))
    expect(kind('Силовая').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }))

    // last workouts of each participant: date, note (or exercises), number of exercises
    const clientWorkout = await screen.findByRole('button', { name: /Присед, Жим ногами, Выпады/ })
    expect(clientWorkout.textContent).toContain('25 сен')
    expect(clientWorkout.textContent).toContain('3 упр.')
    expect(screen.getByRole('button', { name: /Руки/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Ноги/ })).toBeTruthy()  // template

    fireEvent.click(clientWorkout)

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(STARTED))
    expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([{ participants: [900, 5], source: { session_id: 8 } }])
  })

  it('a client starts with the kind of workout and can start a strength one from scratch', async () => {
    const { fetchMock, onStarted } = setup(false)
    expect(screen.queryByText('Кто тренируется')).toBeNull()
    expect(screen.getByText('Что за тренировка')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }))
    fireEvent.click(await screen.findByRole('button', { name: 'С нуля' }))

    await waitFor(() => expect(onStarted).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([{ participants: [900], source: null }])
    expect(requests(fetchMock)).not.toContain('GET /api/admin/users')
  })

  it('«Старт» on a template starts with that template', async () => {
    const { fetchMock, onStarted } = setup(false, TEMPLATE)
    await waitFor(() => expect(onStarted).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([{ participants: [900], source: { template_id: 3 } }])
  })
})

describe('«Что за тренировка»: strength, boxing, other', () => {
  it('three kinds, strength chosen by default; strength leads to «С чего начать»', async () => {
    setup(false)
    expect(screen.getAllByRole('radio').map(r => r.textContent)).toEqual(['Силовая', 'Бокс', 'Другое'])
    expect(kind('Силовая').getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByLabelText('Что делали')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }))

    expect(await screen.findByText('С чего начать')).toBeTruthy()
  })

  it('the trainer records boxing for himself and a client: text, «Сохранить», saved at once', async () => {
    const { fetchMock, onNoteSaved, onStarted } = setup(true)
    fireEvent.click(await screen.findByRole('button', { name: 'Иван' }))
    fireEvent.click(screen.getByRole('button', { name: 'Дальше' }))

    fireEvent.click(kind('Бокс'))
    expect(screen.queryByRole('button', { name: 'Дальше' })).toBeNull()
    const save = screen.getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)  // nothing written yet
    fireEvent.change(screen.getByLabelText('Что делали'), { target: { value: '  3 раунда на мешке\nспарринг  ' } })
    fireEvent.click(save)

    await waitFor(() => expect(onNoteSaved).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/sessions/note')).toEqual([
      { participants: [900, 5], kind: 'boxing', notes: '3 раунда на мешке\nспарринг' },
    ])
    expect(onStarted).not.toHaveBeenCalled()
    expect(requests(fetchMock)).not.toContain('POST /api/live')
  })

  it('a client records «Другое» only for themselves', async () => {
    const { fetchMock, onNoteSaved } = setup(false)
    fireEvent.click(kind('Другое'))
    fireEvent.change(screen.getByLabelText('Что делали'), { target: { value: 'йога 40 минут' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(onNoteSaved).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/sessions/note')).toEqual([{ participants: [900], kind: 'other', notes: 'йога 40 минут' }])
  })
})
