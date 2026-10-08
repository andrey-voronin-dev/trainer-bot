import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { WorkoutSession, WorkoutSet } from '../api/types'
import { answerConfirm, bodiesOf, mockApi, requests, type MockRequest } from '../test/mockApi'
import SessionEditor from './SessionEditor'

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
    { exercise: 'Присед', order: 1, effort: null, note: null },
    { exercise: 'Жим ногами', order: 2, effort: null, note: null },
  ],
  sets: [
    set(70, 1, { weight_kg: 60, warmup: true }),
    set(71, 2), set(72, 3),
    set(80, 1, { exercise: 'Жим ногами', weight_kg: 50, per_side: true, reps: 10 }),
  ],
}

const DICTIONARY = { groups: ['ноги'], exercises: [{ name: 'Выпады', group: 'ноги', synonyms: [] }] }

function setup(s: WorkoutSession = session) {
  let nextId = 900
  const fetchMock = mockApi({
    '/api/sessions/7': s,
    '/api/live/sets/71': null,
    '/api/live/sets/72': null,
    '/api/live/sets/80': null,
    '/api/exercises': DICTIONARY,
    'POST /api/live/sessions/7/sets': ({ body }: MockRequest) => ({ ...body, id: nextId++, rpe: null }),
  })
  const onDeleted = vi.fn()
  const onUpdated = vi.fn()
  const onDone = vi.fn()
  render(<SessionEditor session={s} onDeleted={onDeleted} onUpdated={onUpdated} onDone={onDone} />)
  return { fetchMock, onDeleted, onUpdated, onDone }
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement

describe('«Изменить тренировку»', () => {
  it('every set in fields, full weight (an older per-side one ×2), the warm-up marked', () => {
    setup()
    expect(field('Присед, подход 1: вес').value).toBe('60')
    expect(field('Присед, подход 2: повторы').value).toBe('5')
    expect(field('Жим ногами, подход 1: вес').value).toBe('100')
    expect(within(screen.getByRole('region', { name: 'Присед' })).getByText('разминка')).toBeTruthy()
    expect(field('Минут').value).toBe('60')
  })

  it('a changed set is saved through the live API, as the full weight', async () => {
    const { fetchMock, onUpdated, onDone } = setup()
    fireEvent.change(field('Присед, подход 2: вес'), { target: { value: '102,5' } })
    fireEvent.change(field('Жим ногами, подход 1: повторы'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(requests(fetchMock)).toEqual(['PATCH /api/sessions/7', 'PATCH /api/live/sets/71', 'PATCH /api/live/sets/80'])
    expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/71')).toEqual([{ weight_kg: 102.5, reps: 5, per_side: false }])
    expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/80')).toEqual([{ weight_kg: 100, reps: 12, per_side: false }])
    expect(onUpdated).toHaveBeenCalled()
  })

  it('a forgotten set: «+ подход» like the last working one, numbered after the stored ones', async () => {
    const { fetchMock, onUpdated } = setup()
    fireEvent.click(within(screen.getByRole('region', { name: 'Присед' })).getByRole('button', { name: 'подход' }))
    expect(field('Присед, подход 4: вес').value).toBe('100')
    fireEvent.change(field('Присед, подход 4: повторы'), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(onUpdated).toHaveBeenCalled())
    const [posted] = bodiesOf(fetchMock, 'POST /api/live/sessions/7/sets')
    expect(posted).toMatchObject({ exercise: 'Присед', set_no: 4, weight_kg: 100, reps: 4, per_side: false, warmup: false })
    expect(onUpdated.mock.calls[0][0].sets).toHaveLength(5)
  })

  it('a forgotten exercise: «+ упражнение» from the window, then its weight', async () => {
    const { fetchMock, onDone } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'упражнение' }))
    fireEvent.click(await screen.findByRole('button', { name: /Выпады/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Добавить/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(await screen.findByText('Проверь «Выпады»: вес — число, повторы — целое число')).toBeTruthy()

    fireEvent.change(field('Выпады, подход 1: вес'), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/7/sets')).toMatchObject([{ exercise: 'Выпады', set_no: 1, weight_kg: 20, reps: 10 }])
  })

  it('boxing: the text is the workout, no sets', () => {
    mockApi({})
    const boxing: WorkoutSession = { ...session, id: 8, kind: 'boxing', notes: '3 раунда на мешке', exercises: [], sets: [] }
    render(<SessionEditor session={boxing} onDeleted={() => {}} onUpdated={() => {}} onDone={() => {}} />)
    expect((screen.getByLabelText('Что делали') as HTMLTextAreaElement).value).toBe('3 раунда на мешке')
    expect(screen.queryByRole('button', { name: 'упражнение' })).toBeNull()
  })
})

describe('«Изменить тренировку»: deleting asks first', () => {
  it('keeps the workout when the user declines, deletes it after «да»', async () => {
    const { fetchMock, onDeleted } = setup()
    const no = answerConfirm(false)
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку' }))
    await waitFor(() => expect(no).toHaveBeenCalled())
    expect(no.mock.calls[0][0]).toMatch(/^Удалить тренировку от /)
    expect(requests(fetchMock)).toEqual([])

    answerConfirm(true)
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку' }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(requests(fetchMock)).toEqual(['DELETE /api/sessions/7'])
  })

  it('a stored set asks; one added here just goes', async () => {
    const { fetchMock } = setup()
    const confirm = answerConfirm(false)
    fireEvent.click(screen.getByRole('button', { name: 'Удалить: Присед, подход 3' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Удалить подход 3 «Присед» (100 × 5)? Это нельзя отменить.'))
    expect(requests(fetchMock)).toEqual([])

    answerConfirm(true)
    fireEvent.click(screen.getByRole('button', { name: 'Удалить: Присед, подход 3' }))
    await waitFor(() => expect(requests(fetchMock)).toEqual(['DELETE /api/live/sets/72']))
    expect(screen.queryByLabelText('Присед, подход 3: вес')).toBeNull()

    fireEvent.click(within(screen.getByRole('region', { name: 'Присед' })).getByRole('button', { name: 'подход' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить: Присед, подход 3' }))
    expect(screen.queryByLabelText('Присед, подход 3: вес')).toBeNull()
    expect(requests(fetchMock)).toEqual(['DELETE /api/live/sets/72'])
  })
})
