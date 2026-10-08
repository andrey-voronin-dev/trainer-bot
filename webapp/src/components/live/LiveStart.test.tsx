import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminBookingSlot, LiveWorkout, Plan, WorkoutSession } from '../../api/types'
import { bodiesOf, mockApi, requests, type MockRequest } from '../../test/mockApi'
import LiveStart from './LiveStart'

const ME = { id: 900, first_name: 'Тренер' }
const IVAN = 5
const PETR = 6
const OLGA = 7
const CURL = 'Подъём гантелей на бицепс'
const NOW = '2026-10-04T12:00:00Z'  // 15:00 in Moscow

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
const BACK = plan(9, IVAN, 'Спина', ['Тяга в наклоне'], '2026-10-01')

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

const USERS = [
  { id: ME.id, first_name: 'Тренер', username: null, last_done: '2026-10-03' },
  { id: IVAN, first_name: 'Иван', username: 'ivan', last_done: '2026-10-01' },
  { id: PETR, first_name: 'Пётр', username: null, last_done: '2026-09-28' },
  { id: OLGA, first_name: 'Ольга', username: null, last_done: null },
]

const booking = (booking_id: number, user_id: number, first_name: string, slot_time: string): AdminBookingSlot => ({
  booking_id, slot_time, user_id, first_name, username: null,
})
// Petr's hour is over, Ivan's starts within the hour: Ivan is the client of the trainer by default
const TODAY = [booking(1, PETR, 'Пётр', '2026-10-04T08:00:00'), booking(2, IVAN, 'Иван', '2026-10-04T13:00:00')]

const STARTED: LiveWorkout = { joint_id: null, started_at: '2026-10-04T12:32:00Z', sessions: [] }

/** The server's answer to a note workout: one finished session per participant. */
const saveNote = ({ body }: MockRequest) => (body.participants as number[]).map((user_id, i) => ({
  id: 70 + i, user_id, started_at: NOW, finished_at: NOW, notes: body.notes, kind: body.kind, exercises: [], sets: [],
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

function setup(isTrainer: boolean, plans: Record<number, Plan[]> = {}, bookings: AdminBookingSlot[] = [], initialClient: number | null = null) {
  const fetchMock = mockApi({
    '/api/admin/users': USERS,
    '/api/admin/bookings': bookings,
    '/api/sessions': { sessions: [finished(17, ME.id, null, [CURL, 'Скручивания'])], has_more: false },
    [`/api/admin/clients/${IVAN}/sessions`]: { sessions: [finished(18, IVAN, null, ['Присед', 'Жим ногами', 'Выпады'])], has_more: false },
    [`/api/admin/clients/${PETR}/sessions`]: { sessions: [], has_more: false },
    '/api/exercises': DICTIONARY,
    '/api/live/last-all': [{ exercise: 'Присед', date: '2026-09-30', weight_kg: 100, reps: 5 }],
    ...plansServer(plans),
    'POST /api/live': STARTED,
    'POST /api/sessions/note': saveNote,
  })
  const onStarted = vi.fn()
  const onNoteSaved = vi.fn()
  render(<LiveStart me={ME} isTrainer={isTrainer} initialClient={initialClient} onStarted={onStarted} onNoteSaved={onNoteSaved} onClose={() => {}} />)
  return { fetchMock, onStarted, onNoteSaved }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { vi.useRealTimers() })

const kind = (name: string) => screen.getByRole('radio', { name })
const block = (who: string) => screen.findByRole('group', { name: `С чего начать: ${who}` })
const card = (region: HTMLElement) => region.querySelector('.st-card') as HTMLElement
/** What the card says is chosen, and the caption above it. */
const chosen = (region: HTMLElement) => card(region).getAttribute('aria-label')!.replace(/^Выбрано: /, '')
const label = (region: HTMLElement) => region.querySelector(':scope > .t-l')!.textContent
/** The number on the card: days since the source was done; «ещё не было» when never. */
const days = (region: HTMLElement) => card(region).querySelector('.st-num .sr-only')!.textContent
/** The words under the number: «дня назад», «ещё не было». */
const caption = (region: HTMLElement) => card(region).querySelector('.st-foot > .t-s, .st-side > .t-s')?.textContent
const showAll = (region: HTMLElement) => fireEvent.click(within(region).getByRole('button', { name: 'Показать все' }))
/** The plans in the open list, in the order of the queue. */
const listed = (region: HTMLElement) =>
  [...region.querySelectorAll('.st-list .st-opt .t-bs')].map(e => e.textContent)
const startButton = () => screen.getByRole('button', { name: 'Начать' }) as HTMLButtonElement
const clientSlot = () => screen.getByRole('button', { name: /^Клиент: |^Добавить клиента$/ })
const sheet = () => screen.getByRole('dialog', { name: 'С кем тренируешься' })
/** The rows of the client sheet under a heading: the name and what is to the right of it. */
const sheetRows = (heading: string) =>
  [...within(sheet()).getByText(heading).nextElementSibling!.querySelectorAll('.t-row')].map(row => row.textContent)

describe('«Кто тренируется»: the trainer and the client booked nearest today', () => {
  it('the client booked next is chosen already; «Начать» sends both with their next plans', async () => {
    const { fetchMock, onStarted } = setup(true, { [ME.id]: [CHEST, LEGS], [IVAN]: [BACK] }, TODAY)

    await waitFor(() => expect(clientSlot().getAttribute('aria-label')).toBe('Клиент: Иван — выбрать другого'))
    expect(screen.getByRole('button', { name: 'Я' }).getAttribute('aria-pressed')).toBe('true')
    const mine = await block('Я')
    const ivan = await block('Иван')
    await waitFor(() => expect(startButton().disabled).toBe(false))
    // two people: short cards, each says whose it is
    expect(card(mine).classList.contains('st-card--short')).toBe(true)
    expect(label(mine)).toBe('Я · следующий по очереди')
    expect(chosen(mine)).toBe('Грудь')
    expect(label(ivan)).toBe('Иван · следующий по очереди')
    expect(chosen(ivan)).toBe('Спина')
    expect(days(ivan)).toBe('3')
    expect(caption(ivan)).toBe('дня назад')

    fireEvent.click(startButton())

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(STARTED))
    expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([{
      participants: [ME.id, IVAN], sources: [{ user_id: ME.id, plan_id: 3 }, { user_id: IVAN, plan_id: 9 }],
    }])
  })

  it('the sheet: a search, those booked today with their time, everyone else by their last workout', async () => {
    setup(true, {}, TODAY)
    await waitFor(() => expect(clientSlot().getAttribute('aria-label')).toBe('Клиент: Иван — выбрать другого'))
    fireEvent.click(clientSlot())

    expect(sheetRows('Сегодня записаны')).toEqual(['Пётр11:00', 'Иван16:00'])
    expect(sheetRows('Все клиенты')).toEqual(['Ольгатренировок не было'])
    expect(within(sheet()).getByRole('button', { name: /^Иван/ }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.change(within(sheet()).getByLabelText('Поиск клиента'), { target: { value: 'оль' } })
    expect(within(sheet()).queryByText('Сегодня записаны')).toBeNull()
    expect(sheetRows('Все клиенты')).toEqual(['Ольгатренировок не было'])

    fireEvent.click(within(sheet()).getByRole('button', { name: /^Ольга/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(clientSlot().getAttribute('aria-label')).toBe('Клиент: Ольга — выбрать другого')
    expect(await block('Ольга')).toBeTruthy()
  })

  it('opened from a client\'s card: that client is chosen, not the one booked now', async () => {
    setup(true, {}, TODAY, PETR)
    await waitFor(() => expect(clientSlot().getAttribute('aria-label')).toBe('Клиент: Пётр — выбрать другого'))
    fireEvent.click(clientSlot())
    await waitFor(() => expect(sheetRows('Сегодня записаны')).toEqual(['Пётр11:00', 'Иван16:00']))  // bookings came
    expect(within(sheet()).getByRole('button', { name: /^Пётр/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('a client booked for the evening is not chosen in the morning: still in «Сегодня записаны»', async () => {
    setup(true, {}, [booking(2, IVAN, 'Иван', '2026-10-04T16:00:00')])
    await waitFor(() => expect(clientSlot().getAttribute('aria-label')).toBe('Добавить клиента'))
    fireEvent.click(clientSlot())
    expect(sheetRows('Сегодня записаны')).toEqual(['Иван19:00'])
  })

  it('everyone not booked, the ones who trained lately first', async () => {
    setup(true)
    await waitFor(() => expect(clientSlot().getAttribute('aria-label')).toBe('Добавить клиента'))
    expect(screen.queryByRole('group', { name: /Иван/ })).toBeNull()
    fireEvent.click(clientSlot())

    expect(within(sheet()).queryByText('Сегодня записаны')).toBeNull()
    expect(sheetRows('Все клиенты')).toEqual(['Иван01.10последняя', 'Пётр28.09последняя', 'Ольгатренировок не было'])
    expect(within(sheet()).queryByRole('button', { name: 'Без клиента' })).toBeNull()
  })

  it('«Без клиента» — only me; «Я» off — only the client, in blue with the name; somebody always trains', async () => {
    const { fetchMock } = setup(true, { [IVAN]: [BACK] }, TODAY)
    await waitFor(() => expect(clientSlot().getAttribute('aria-label')).toBe('Клиент: Иван — выбрать другого'))
    const me = screen.getByRole('button', { name: 'Я' })

    fireEvent.click(me)
    expect(me.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('group', { name: 'С чего начать: Я' })).toBeNull()
    const ivan = await block('Иван')
    expect(card(ivan).classList.contains('st-card--tall')).toBe(true)
    expect(label(ivan)).toBe('Иван · следующий по очереди')
    expect(card(ivan).style.borderColor).toBe('rgb(79, 209, 255)')

    // without a client «Я» comes back on by itself
    fireEvent.click(clientSlot())
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Без клиента' }))
    expect(me.getAttribute('aria-pressed')).toBe('true')
    expect(clientSlot().getAttribute('aria-label')).toBe('Добавить клиента')
    fireEvent.click(me)
    expect(me.getAttribute('aria-pressed')).toBe('true')

    const mine = await block('Я')
    expect(card(mine).style.borderColor).toBe('rgb(255, 178, 63)')
    expect(label(mine)).toBe('планов пока нет')
    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([
      { participants: [ME.id], sources: [{ user_id: ME.id }] },
    ]))
  })

  it('a client has no «Кто тренируется» and asks nothing about other people', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [CHEST] })
    expect(await block('Я')).toBeTruthy()
    expect(screen.queryByText('Кто тренируется')).toBeNull()
    expect(requests(fetchMock).filter(r => r.includes('/api/admin/'))).toEqual([])
  })
})

describe('«С чего начать»: the next plan is chosen already', () => {
  it('one person: a tall card with the exercises and days since; a tap in the list only chooses', async () => {
    const { fetchMock, onStarted } = setup(false, { [ME.id]: [CHEST, LEGS] })
    const mine = await block('Я')
    await waitFor(() => expect(chosen(mine)).toBe('Грудь'))
    expect(card(mine).classList.contains('st-card--tall')).toBe(true)
    expect(label(mine)).toBe('следующий по очереди')
    expect(within(card(mine)).getByText('Жим лёжа · Разводка гантелей')).toBeTruthy()
    expect(days(mine)).toBe('ещё не было')
    expect(caption(mine)).toBe('ещё не было')
    expect(mine.querySelector('.st-list')).toBeNull()  // the rest only after «Показать все»

    showAll(mine)
    expect(listed(mine)).toEqual(['Ноги', 'С нуля — выберу упражнения сам'])
    fireEvent.click(within(mine).getByRole('button', { name: /^Ноги/ }))

    expect(chosen(mine)).toBe('Ноги')
    expect(label(mine)).toBe('план')
    expect(days(mine)).toBe('4')
    expect(caption(mine)).toBe('дня назад')
    expect(mine.querySelector('.st-list')).toBeNull()  // folded again
    expect(onStarted).not.toHaveBeenCalled()
    expect(requests(fetchMock)).not.toContain('POST /api/live')

    fireEvent.click(startButton())
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([
      { participants: [ME.id], sources: [{ user_id: ME.id, plan_id: 4 }] },
    ]))
  })

  it('«Показать все»: the other plans, «Новый план», «Прошедшие», «С нуля»; a past workout is chosen as is', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [CHEST, LEGS] })
    const mine = await block('Я')
    await waitFor(() => expect(chosen(mine)).toBe('Грудь'))
    const more = within(mine).getByRole('button', { name: 'Показать все' })
    expect(more.getAttribute('aria-expanded')).toBe('false')

    showAll(mine)

    expect(within(mine).getByRole('button', { name: 'Свернуть' }).getAttribute('aria-expanded')).toBe('true')
    expect(listed(mine)).toEqual(['Ноги', 'С нуля — выберу упражнения сам'])
    expect(within(mine).getByRole('button', { name: 'Новый план' })).toBeTruthy()
    expect(within(mine).getByText('Прошедшие')).toBeTruthy()

    fireEvent.click(within(mine).getByRole('button', { name: /^25\.09/ }))
    expect(chosen(mine)).toBe(`${CURL}, Скручивания`)
    expect(label(mine)).toBe('как в прошлый раз')
    expect(days(mine)).toBe('9')
    expect(caption(mine)).toBe('дней назад')

    fireEvent.click(startButton())
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([
      { participants: [ME.id], sources: [{ user_id: ME.id, session_id: 17 }] },
    ]))
  })

  it('«С нуля»: no plan, the number unlit; the plans stay in the list', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [CHEST] })
    const mine = await block('Я')
    await waitFor(() => expect(chosen(mine)).toBe('Грудь'))
    showAll(mine)
    fireEvent.click(within(mine).getByRole('button', { name: 'С нуля — выберу упражнения сам' }))

    expect(chosen(mine)).toBe('С нуля')
    expect(label(mine)).toBe('без плана')
    expect(days(mine)).toBe('ещё не было')
    showAll(mine)
    expect(listed(mine)).toEqual(['Грудь'])

    fireEvent.click(startButton())
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live')).toEqual([
      { participants: [ME.id], sources: [{ user_id: ME.id }] },
    ]))
  })

  it('no plans: «С нуля» with «планов пока нет»; nothing else at all — «Новый план» in place of «Показать все»', async () => {
    setup(true, {}, TODAY)
    const mine = await block('Я')
    await waitFor(() => expect(chosen(mine)).toBe('С нуля'))
    expect(label(mine)).toBe('Я · планов пока нет')
    expect(within(mine).getByRole('button', { name: 'Показать все' })).toBeTruthy()  // past workouts

    fireEvent.click(clientSlot())
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Пётр/ }))
    const petr = await block('Пётр')
    await waitFor(() => expect(chosen(petr)).toBe('С нуля'))
    expect(within(petr).queryByRole('button', { name: 'Показать все' })).toBeNull()
    expect(within(petr).getByRole('button', { name: 'Новый план' })).toBeTruthy()
  })
})

describe('Plans are made and changed on the start screen', () => {
  it('«Новый план»: a name and exercises from the window of ticks; saved for later, nothing starts', async () => {
    const { fetchMock, onStarted } = setup(false, { [ME.id]: [LEGS] })
    const mine = await block('Я')
    await waitFor(() => expect(chosen(mine)).toBe('Ноги'))
    showAll(mine)
    fireEvent.click(within(mine).getByRole('button', { name: 'Новый план' }))

    const editor = () => screen.getByRole('dialog', { name: 'Новый план' })
    const save = () => within(editor()).getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement
    expect(save().disabled).toBe(true)
    fireEvent.change(within(editor()).getByLabelText('Название'), { target: { value: '  Спина ' } })
    expect(save().disabled).toBe(true)  // no exercises yet

    fireEvent.click(within(editor()).getByRole('button', { name: 'Добавить упражнение' }))
    const picker = screen.getByRole('dialog', { name: 'Добавить упражнения' })
    fireEvent.click(within(picker).getByRole('button', { name: /^Подтягивания/ }))
    fireEvent.click(within(picker).getByRole('button', { name: /^Присед/ }))
    expect(within(picker).queryByRole('checkbox')).toBeNull()  // no «И Иван тоже» in a plan
    fireEvent.click(within(picker).getByRole('button', { name: /^Добавить 2$/ }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Добавить упражнения' })).toBeNull())
    const list = within(editor()).getByRole('list', { name: 'Упражнения плана' })
    expect([...list.querySelectorAll('.pe-row__name')].map(e => e.textContent)).toEqual(['Подтягивания', 'Присед'])
    // «прошлый раз» of each exercise, from one request
    expect([...list.querySelectorAll('.pe-row .t-s')].map(e => e.textContent)).toEqual(['ещё не было', 'прошлый раз 100 × 5'])
    fireEvent.click(save())

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Новый план' })).toBeNull())
    expect(bodiesOf(fetchMock, 'POST /api/plans')).toEqual([{ name: 'Спина', exercises: ['Подтягивания', 'Присед'] }])
    // never done, the new plan heads the queue; what was chosen for today stays
    expect(chosen(mine)).toBe('Ноги')
    expect(label(mine)).toBe('план')
    await waitFor(() => expect(listed(mine)).toEqual(['Спина', 'С нуля — выберу упражнения сам']))  // the list stays open
    expect(onStarted).not.toHaveBeenCalled()
    expect(requests(fetchMock)).not.toContain('POST /api/live')
  })

  it('«Сохранить как план» on a past workout: its exercises, named by their groups; the trainer saves the client’s', async () => {
    const { fetchMock } = setup(true, { [ME.id]: [], [IVAN]: [] }, TODAY)
    const mine = await block('Я')
    const ivan = await block('Иван')

    showAll(mine)
    fireEvent.click(within(mine).getByRole('button', { name: 'Сохранить как план: 25.09' }))
    let editor = screen.getByRole('dialog', { name: 'Сохранить как план' })
    expect((within(editor).getByLabelText('Название') as HTMLInputElement).value).toBe('Руки + пресс')
    expect([...editor.querySelectorAll('.pe-row__name')].map(e => e.textContent)).toEqual([CURL, 'Скручивания'])
    fireEvent.change(within(editor).getByLabelText('Название'), { target: { value: 'Руки' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Ivan's past workout chosen first, then saved from its card as Ivan's plan
    showAll(ivan)
    fireEvent.click(within(ivan).getByRole('button', { name: /^25\.09/ }))
    fireEvent.click(within(card(ivan)).getByRole('button', { name: 'Сохранить как план' }))
    editor = screen.getByRole('dialog', { name: 'Сохранить как план' })
    expect(within(editor).getByText('Иван')).toBeTruthy()  // whose plan it is
    expect((within(editor).getByLabelText('Название') as HTMLInputElement).value).toBe('Ноги')
    fireEvent.click(within(editor).getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/plans')).toEqual([
      { name: 'Руки', exercises: [CURL, 'Скручивания'] },
      { name: 'Ноги', exercises: ['Присед', 'Жим ногами', 'Выпады'], user_id: IVAN },
    ]))
    expect(requests(fetchMock)).toContain(`GET /api/plans?user_id=${IVAN}`)
    expect(requests(fetchMock)).toContain(`GET /api/live/last-all?user_id=${IVAN}`)
    await waitFor(() => expect(requests(fetchMock).filter(r => r === `GET /api/plans?user_id=${IVAN}`)).toHaveLength(2))
    showAll(ivan)
    await waitFor(() => expect(listed(ivan)).toContain('Ноги'))
  })

  it('«Изменить» on the card: name, exercises and their order by the handle', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [LEGS, CHEST] })
    const mine = await block('Я')
    await waitFor(() => expect(chosen(mine)).toBe('Ноги'))

    fireEvent.click(within(card(mine)).getByRole('button', { name: 'Изменить' }))
    const editor = screen.getByRole('dialog', { name: 'Изменить план' })
    const names = () => [...editor.querySelectorAll('.pe-row__name')].map(e => e.textContent)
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
    await waitFor(() => expect(chosen(mine)).toBe('Выпады'))
  })

  it('«Удалить план» asks inside the app first; the chosen plan gives way to the next one', async () => {
    const { fetchMock } = setup(false, { [ME.id]: [CHEST, LEGS] })
    const mine = await block('Я')
    await waitFor(() => expect(chosen(mine)).toBe('Грудь'))

    fireEvent.click(within(card(mine)).getByRole('button', { name: 'Изменить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить план' }))
    let ask = screen.getByRole('dialog', { name: 'Удалить план «Грудь»?' })
    fireEvent.click(within(ask).getByRole('button', { name: 'Отмена' }))
    expect(requests(fetchMock).filter(r => r.startsWith('DELETE'))).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Удалить план' }))
    ask = screen.getByRole('dialog', { name: 'Удалить план «Грудь»?' })
    fireEvent.click(within(ask).getByRole('button', { name: 'Удалить' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(requests(fetchMock).filter(r => r.startsWith('DELETE'))).toEqual(['DELETE /api/plans/3'])
    await waitFor(() => expect(chosen(mine)).toBe('Ноги'))
    expect(label(mine)).toBe('следующий по очереди')
  })
})

describe('«Что за тренировка»: strength, boxing, other', () => {
  it('three kinds, strength chosen by default; boxing and other are a text, no plans', async () => {
    setup(false, { [ME.id]: [CHEST] })
    expect(screen.getAllByRole('radio').map(r => r.textContent)).toEqual(['Силовая', 'Бокс', 'Другое'])
    expect(kind('Силовая').getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByLabelText('Что делали')).toBeNull()
    expect(await block('Я')).toBeTruthy()

    fireEvent.click(kind('Бокс'))
    expect(screen.queryByText('С чего начать')).toBeNull()
    expect(screen.getByLabelText('Что делали')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Начать' })).toBeNull()
  })

  it('the trainer records boxing for himself and a client: text, «Сохранить бокс», saved at once', async () => {
    const { fetchMock, onNoteSaved, onStarted } = setup(true, {}, TODAY)
    await waitFor(() => expect(clientSlot().getAttribute('aria-label')).toBe('Клиент: Иван — выбрать другого'))

    fireEvent.click(kind('Бокс'))
    const save = screen.getByRole('button', { name: 'Сохранить бокс' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)  // nothing written yet
    fireEvent.change(screen.getByLabelText('Что делали'), { target: { value: '  3 раунда на мешке\nспарринг  ' } })
    fireEvent.click(save)

    await waitFor(() => expect(onNoteSaved).toHaveBeenCalled())
    expect(bodiesOf(fetchMock, 'POST /api/sessions/note')).toEqual([
      { participants: [ME.id, IVAN], kind: 'boxing', notes: '3 раунда на мешке\nспарринг' },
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
    expect(bodiesOf(fetchMock, 'POST /api/sessions/note')).toEqual([{ participants: [ME.id], kind: 'other', notes: 'йога 40 минут' }])
  })
})
