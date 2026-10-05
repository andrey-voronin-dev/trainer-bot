import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LiveWorkout, Plan, WorkoutSession } from '../../api/types'
import { mskShortDate } from '../../lib/time'
import { bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import LiveStart from './LiveStart'

const ME = { id: 900, first_name: 'Тренер' }
const IVAN = 5
const CURL = 'Подъём гантелей на бицепс'
const DATE = mskShortDate('2026-09-25T15:00:00')  // of the past workouts below

const finished = (id: number, user_id: number, notes: string | null, names: string[]): WorkoutSession => ({
  id, user_id, started_at: '2026-09-25T15:00:00', finished_at: '2026-09-25T16:00:00', notes, kind: 'strength',
  exercises: names.map((exercise, i) => ({ exercise, order: i + 1, effort: null, note: null })),
  sets: [],
})

const plan = (id: number, user_id: number, name: string, exercises: string[], last_done: string | null = null): Plan => ({
  id, user_id, name, created_at: '2026-09-01T00:00:00', exercises, last_done,
})

const CHEST = plan(3, ME.id, 'Грудь', ['Жим лёжа', 'Разводка гантелей'])
const LEGS = plan(4, ME.id, 'Ноги', ['Присед', 'Выпады'], '2026-09-30')
const BACK = plan(9, IVAN, 'Спина', ['Тяга в наклоне'], '2026-09-30')

const DICTIONARY = {
  format: 'trena-exercises', version: 1, groups: ['ноги', 'спина', 'грудь', 'руки', 'пресс'],
  exercises: [
    { name: 'Присед', group: 'ноги', synonyms: [], custom: false },
    { name: 'Выпады', group: 'ноги', synonyms: [], custom: false },
    { name: 'Жим лёжа', group: 'грудь', synonyms: [], custom: false },
    { name: 'Тяга в наклоне', group: 'спина', synonyms: [], custom: false },
    { name: 'Подтягивания', group: 'спина', synonyms: [], custom: false },
    { name: CURL, group: 'руки', synonyms: [], custom: false },
    { name: 'Скручивания', group: 'пресс', synonyms: [], custom: false },
  ],
}

const STARTED: LiveWorkout = { joint_id: null, started_at: '2026-10-04T15:32:00Z', sessions: [] }

/** The server's answer to a note workout: one finished session per participant. */
const saveNote = ({ body }: MockRequest) => (body.participants as number[]).map((user_id, i) => ({
  id: 70 + i, user_id, started_at: '2026-10-04T15:00:00', finished_at: '2026-10-04T15:00:00',
  notes: body.notes, kind: body.kind, exercises: [], sets: [],
}))

/** Plans on the "server": a list per person in the order of the queue; a new plan has never
 *  been done, so it goes after the other never-done ones. */
function plansServer(initial: Record<number, Plan[]>) {
  const byUser: Record<number, Plan[]> = Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v.map(p => ({ ...p }))]))
  let nextId = 50
  const owner = (url: string) => Number(/user_id=(\d+)/.exec(url)?.[1] ?? ME.id)
  const find = (id: number) => Object.values(byUser).flat().find(p => p.id === id)!
  const routes: Record<string, unknown> = {
    '/api/plans': ({ url }: MockRequest) => byUser[owner(url)] ?? [],
    'POST /api/plans': ({ body }: MockRequest) => {
      const created = plan(nextId++, body.user_id ?? ME.id, body.name, body.exercises)
      const list = (byUser[created.user_id] ??= [])
      const firstDone = list.findIndex(p => p.last_done !== null)
      list.splice(firstDone < 0 ? list.length : firstDone, 0, created)
      return created
    },
  }
  for (const p of Object.values(initial).flat()) {
    routes[`PUT /api/plans/${p.id}`] = ({ body }: MockRequest) => Object.assign(find(p.id), body)
    routes[`DELETE /api/plans/${p.id}`] = () => {
      for (const list of Object.values(byUser)) {
        const i = list.findIndex(x => x.id === p.id)
        if (i >= 0) list.splice(i, 1)
      }
      return null
    }
  }
  return routes
}

function setup(isTrainer: boolean, plans: Record<number, Plan[]> = {}) {
  const fetchMock = mockApi({
    '/api/admin/users': [{ id: 900, first_name: 'Тренер', username: null }, { id: IVAN, first_name: 'Иван', username: 'ivan' }],
    '/api/sessions': { sessions: [finished(7, 900, null, [CURL, 'Скручивания'])], has_more: false },
    '/api/admin/clients/5/sessions': { sessions: [finished(8, IVAN, null, ['Присед', 'Жим ногами', 'Выпады'])], has_more: false },
    '/api/exercises': DICTIONARY,
    ...plansServer(plans),
    'POST /api/live': STARTED,
    'POST /api/sessions/note': saveNote,
  })
  const onStarted = vi.fn()
  const onNoteSaved = vi.fn()
  render(<LiveStart me={ME} isTrainer={isTrainer} onStarted={onStarted} onNoteSaved={onNoteSaved} onClose={() => {}} />)
  return { fetchMock, onStarted, onNoteSaved }
}

const kind = (name: string) => screen.getByRole('radio', { name })
const block = (who: string) => screen.findByRole('region', { name: `С чего начать: ${who}` })
/** The options of a block that can be chosen, in order: their text and whether chosen. */
const options = (region: HTMLElement) =>
  within(region).getAllByRole('button', { pressed: undefined })
    .filter(b => b.hasAttribute('aria-pressed'))
    .map(b => `${b.getAttribute('aria-pressed') === 'true' ? '(•) ' : '( ) '}${b.textContent}`)
const chosenIn = (region: HTMLElement) => options(region).filter(o => o.startsWith('(•)')).map(o => o.slice(4))

async function toSource(isTrainer: boolean, withIvan = false) {
  if (withIvan) fireEvent.click(await screen.findByRole('button', { name: 'Иван' }))
  if (isTrainer) fireEvent.click(screen.getByRole('button', { name: 'Дальше' }))
  fireEvent.click(screen.getByRole('button', { name: 'Дальше' }))  // «Силовая»
}

const startButton = () => screen.getByRole('button', { name: 'Начать' }) as HTMLButtonElement

describe('«С чего начать»: the next plan of each participant is chosen already', () => {
  it('each person has their own block with their own next plan; «Начать» sends a source per person', async () => {
    const { fetchMock, onStarted } = setup(true, { [ME.id]: [CHEST, LEGS], [IVAN]: [BACK] })
    await toSource(true, true)

    const mine = await block('Я')
    const ivan = await block('Иван')
    await waitFor(() => expect(startButton().disabled).toBe(false))
    expect(chosenIn(mine)).toEqual(['Следующий по очередиГрудь2 упр. · ещё не делал'])
    expect(chosenIn(ivan)).toEqual(['Следующий по очередиСпина1 упр. · последний раз 30.09'])
    // names in the colours of the workout tabs, only when several people train
    expect(within(mine).getByRole('heading', { name: 'Я' }).style.getPropertyValue('--person')).toBe('#f59a3d')
    expect(within(ivan).getByRole('heading', { name: 'Иван' }).style.getPropertyValue('--person')).toBe('#2aa8ff')
    expect(within(mine).queryByText('Ноги')).toBeNull()  // the rest only after «Показать все»
    expect(within(mine).queryByText('Прошедшие')).toBeNull()

    fireEvent.click(startButton())

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(STARTED))
    expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([{
      participants: [900, IVAN], sources: [{ user_id: 900, plan_id: 3 }, { user_id: IVAN, plan_id: 9 }],
    }])
  })

  it('one person: no name above the block; a tap only chooses, «Начать» starts', async () => {
    const { fetchMock, onStarted } = setup(false, { [ME.id]: [CHEST] })
    await toSource(false)
    const mine = await block('Я')
    expect(within(mine).queryByRole('heading')).toBeNull()
    await waitFor(() => expect(startButton().disabled).toBe(false))

    fireEvent.click(within(mine).getByRole('button', { name: /Грудь/ }))
    expect(onStarted).not.toHaveBeenCalled()
    expect(requests(fetchMock)).not.toContain('POST /api/live')
  })

  it('«Показать все»: the other plans in queue order, past workouts, «С нуля»; another one can be chosen', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [CHEST, LEGS] })
    await toSource(false)
    const mine = await block('Я')
    const more = await within(mine).findByRole('button', { name: 'Показать все' })
    expect(more.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(more)

    expect(options(mine)).toEqual([
      '(•) Следующий по очередиГрудь2 упр. · ещё не делал',
      '( ) Ноги2 упр. · последний раз 30.09',
      `( ) ${DATE} · 2 упр.${CURL}, Скручивания`,
      '( ) С нуля',
    ])
    expect(within(mine).getByText('Прошедшие')).toBeTruthy()

    fireEvent.click(within(mine).getByRole('button', { name: new RegExp(`^${DATE}`) }))
    expect(chosenIn(mine)).toEqual([`${DATE} · 2 упр.${CURL}, Скручивания`])

    // folded again, the choice stays in view
    fireEvent.click(within(mine).getByRole('button', { name: 'Свернуть' }))
    expect(options(mine)).toEqual([
      '( ) Следующий по очередиГрудь2 упр. · ещё не делал',
      `(•) ${DATE} · 2 упр.${CURL}, Скручивания`,
    ])

    fireEvent.click(startButton())
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([
      { participants: [900], sources: [{ user_id: 900, session_id: 7 }] },
    ]))
  })

  it('no plans: no top card, «С нуля» chosen, past workouts in view at once', async () => {
    const { fetchMock, onStarted } = setup(false, {})
    expect(screen.queryByText('Кто тренируется')).toBeNull()
    await toSource(false)
    const mine = await block('Я')

    await waitFor(() => expect(chosenIn(mine)).toEqual(['С нуля']))
    expect(within(mine).queryByText('Следующий по очереди')).toBeNull()
    expect(within(mine).queryByRole('button', { name: 'Показать все' })).toBeNull()
    expect(within(mine).getByText('Прошедшие')).toBeTruthy()
    expect(within(mine).getByRole('button', { name: new RegExp(`^${DATE}`) })).toBeTruthy()

    fireEvent.click(startButton())
    await waitFor(() => expect(onStarted).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([{ participants: [900], sources: [{ user_id: 900 }] }])
    expect(requests(fetchMock)).not.toContain('GET /api/admin/users')
  })
})

describe('Plans are made and changed in «С чего начать»', () => {
  it('«Новый план»: a name and exercises from the window of ticks; saved for later, nothing starts', async () => {
    const { fetchMock, onStarted } = setup(true, { [ME.id]: [LEGS], [IVAN]: [] })
    await toSource(true, true)
    const mine = await block('Я')
    fireEvent.click(await within(mine).findByRole('button', { name: 'Показать все' }))
    fireEvent.click(within(mine).getByRole('button', { name: '+ Новый план' }))

    const editor = screen.getByRole('dialog', { name: 'Новый план' })
    const save = within(editor).getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(within(editor).getByLabelText('Название'), { target: { value: '  Спина ' } })
    expect(save.disabled).toBe(true)  // no exercises yet

    fireEvent.click(within(editor).getByRole('button', { name: '+ Упражнения' }))
    const picker = screen.getByRole('dialog', { name: 'Добавить упражнение' })
    fireEvent.click(within(picker).getByRole('button', { name: /^Подтягивания/ }))
    fireEvent.click(within(picker).getByRole('button', { name: /^Тяга в наклоне/ }))
    expect(within(picker).queryByRole('checkbox')).toBeNull()  // no «И Иван тоже» in a plan
    fireEvent.click(within(picker).getByRole('button', { name: 'Добавить 2' }))

    expect(screen.queryByRole('dialog', { name: 'Добавить упражнение' })).toBeNull()
    const list = within(screen.getByRole('dialog', { name: 'Новый план' })).getByRole('list', { name: 'Упражнения плана' })
    expect(within(list).getAllByRole('listitem').map(li => li.querySelector('.plan-ex__name')!.textContent))
      .toEqual(['Подтягивания', 'Тяга в наклоне'])
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Новый план' })).getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Новый план' })).toBeNull())
    expect(bodiesOf(fetchMock, 'POST /api/plans')).toEqual([{ name: 'Спина', exercises: ['Подтягивания', 'Тяга в наклоне'] }])
    // never done, the new plan heads the queue; what was chosen for today stays
    expect(await within(mine).findByText('Спина')).toBeTruthy()
    expect(options(mine)[0]).toBe('( ) Следующий по очередиСпина2 упр. · ещё не делал')
    expect(chosenIn(mine)).toEqual(['Ноги2 упр. · последний раз 30.09'])
    expect(onStarted).not.toHaveBeenCalled()
    expect(requests(fetchMock)).not.toContain('POST /api/live')
  })

  it('«Сохранить как план» on a past workout: the same window with its exercises, named by their groups', async () => {
    const { fetchMock } = setup(true, { [ME.id]: [], [IVAN]: [] })
    await toSource(true, true)
    const mine = await block('Я')
    const ivan = await block('Иван')

    fireEvent.click(await within(mine).findByRole('button', { name: /^Сохранить как план/ }))
    let editor = screen.getByRole('dialog', { name: 'Сохранить как план' })
    expect((within(editor).getByLabelText('Название') as HTMLInputElement).value).toBe('Руки + пресс')
    expect(within(editor).getAllByRole('listitem').map(li => li.querySelector('.plan-ex__name')!.textContent))
      .toEqual([CURL, 'Скручивания'])
    fireEvent.change(within(editor).getByLabelText('Название'), { target: { value: 'Руки' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // the trainer saves Ivan's workout as Ivan's plan
    fireEvent.click(within(ivan).getByRole('button', { name: /^Сохранить как план/ }))
    editor = screen.getByRole('dialog', { name: 'Сохранить как план' })
    expect((within(editor).getByLabelText('Название') as HTMLInputElement).value).toBe('Ноги')
    fireEvent.click(within(editor).getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/plans')).toEqual([
      { name: 'Руки', exercises: [CURL, 'Скручивания'] },
      { name: 'Ноги', exercises: ['Присед', 'Жим ногами', 'Выпады'], user_id: IVAN },
    ]))
    expect(await within(ivan).findByText('Ноги')).toBeTruthy()
    expect(requests(fetchMock)).toContain('GET /api/plans?user_id=5')
  })

  it('«Изменить»: name, exercises and their order by the handle', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [CHEST, LEGS] })
    await toSource(false)
    const mine = await block('Я')
    expect(within(mine).queryByRole('button', { name: /^Изменить/ })).toBeNull()  // folded: no edit buttons
    fireEvent.click(await within(mine).findByRole('button', { name: 'Показать все' }))

    fireEvent.click(within(mine).getByRole('button', { name: 'Изменить план «Ноги»' }))
    const editor = screen.getByRole('dialog', { name: 'Изменить план' })
    const names = () => within(editor).getAllByRole('listitem').map(li => li.querySelector('.plan-ex__name')!.textContent)
    expect(names()).toEqual(['Присед', 'Выпады'])

    const lunges = within(within(editor).getAllByRole('listitem')[1]).getByRole('button', { name: 'Переместить упражнение' })
    lunges.focus()
    fireEvent.keyDown(lunges, { key: 'ArrowUp' })
    expect(names()).toEqual(['Выпады', 'Присед'])
    fireEvent.click(within(editor).getByRole('button', { name: 'Убрать «Присед»' }))
    expect(names()).toEqual(['Выпады'])
    fireEvent.change(within(editor).getByLabelText('Название'), { target: { value: 'Выпады' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/plans/4')).toEqual([{ name: 'Выпады', exercises: ['Выпады'] }]))
    expect(await within(mine).findByText('Выпады')).toBeTruthy()
  })

  it('«Удалить план» asks inside the app first; the chosen plan gives way to the next one', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [CHEST, LEGS] })
    await toSource(false)
    const mine = await block('Я')
    fireEvent.click(await within(mine).findByRole('button', { name: 'Показать все' }))

    fireEvent.click(within(mine).getByRole('button', { name: 'Изменить план «Грудь»' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить план' }))
    let ask = screen.getByRole('dialog', { name: 'Удалить план «Грудь»?' })
    fireEvent.click(within(ask).getByRole('button', { name: 'Отмена' }))
    expect(requests(fetchMock).filter(r => r.startsWith('DELETE'))).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Удалить план' }))
    ask = screen.getByRole('dialog', { name: 'Удалить план «Грудь»?' })
    fireEvent.click(within(ask).getByRole('button', { name: 'Удалить' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(requests(fetchMock).filter(r => r.startsWith('DELETE'))).toEqual(['DELETE /api/plans/3'])
    await waitFor(() => expect(within(mine).queryByText('Грудь')).toBeNull())
    expect(chosenIn(mine)).toEqual(['Следующий по очередиНоги2 упр. · последний раз 30.09'])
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
      { participants: [900, IVAN], kind: 'boxing', notes: '3 раунда на мешке\nспарринг' },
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
