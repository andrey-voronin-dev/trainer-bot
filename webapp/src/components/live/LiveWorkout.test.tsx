import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LastSets, LiveExercise, LiveSession, LiveWorkout as Live } from '../../api/types'
import { answerConfirm, bodiesOf, mockApi, requests, type MockRequest, type Route } from '../../test/mockApi'
import LiveWorkout from './LiveWorkout'

const CURL = 'Подъём гантелей на бицепс'
const SQUAT = 'Присед'

const lastOf = (weight: number, count: number, reps = 10): LastSets => ({
  date: '2026-09-25',
  sets: Array.from({ length: count }, () => ({ weight_kg: weight, per_side: false, reps, side: null, warmup: false })),
})

const exercise = (name: string, fields: Partial<LiveExercise> = {}): LiveExercise => ({
  exercise: name, order: 1, effort: null, note: null, last: lastOf(12, 5), sets: [], ...fields,
})

const me = (exercises = [exercise(CURL)]): LiveSession => ({ session_id: 41, user: { id: 1, first_name: 'Тренер' }, exercises })
const client = (exercises = [exercise(SQUAT, { last: lastOf(60, 3, 8) })]): LiveSession =>
  ({ session_id: 42, user: { id: 5, first_name: 'Иван' }, exercises })

const workout = (...sessions: LiveSession[]): Live => ({ joint_id: null, started_at: '2026-10-04T15:32:00Z', sessions })

const DICTIONARY = {
  format: 'trena-exercises', version: 1, groups: ['ноги', 'руки'],
  exercises: [
    { name: SQUAT, group: 'ноги', synonyms: ['приседания', 'squat'], custom: false },
    { name: CURL, group: 'руки', synonyms: ['бицепс на скамье'], custom: false },
    { name: 'Разгибания на блоке', group: 'руки', synonyms: ['трицепс на блоке', 'французский жим на блоке'], custom: false },
    { name: 'Жим лёжа', group: 'грудь', synonyms: ['жим штанги лёжа'], custom: false },
    { name: 'Тяга в наклоне', group: 'спина', synonyms: ['тяга штанги в наклоне'], custom: false },
  ],
}

let nextSetId = 900
/** The server's answer to a recorded set. */
const storeSet = ({ body }: MockRequest) => ({
  id: nextSetId++, set_no: body.set_no, weight_kg: body.weight_kg, per_side: body.per_side, reps: body.reps,
  side: body.side, warmup: body.warmup, rpe: null, client_uid: body.client_uid,
})

function setup(live: Live, extra: Record<string, Route> = {}) {
  nextSetId = 900
  const fetchMock = mockApi({
    '/api/exercises': DICTIONARY,
    'POST /api/live/sessions/41/sets': storeSet,
    'POST /api/live/sessions/42/sets': storeSet,
    ...extra,
  })
  const onFinished = vi.fn()
  const onDeleted = vi.fn()
  render(<LiveWorkout initial={live} meId={1} onClose={() => {}} onFinished={onFinished} onDeleted={onDeleted} />)
  return { fetchMock, onFinished, onDeleted }
}

/** Rows of an exercise; without a name — of the exercise with the active row (or the first unfolded). */
function rows(name?: string) {
  const lists = screen.queryAllByRole('list', { name: /^Подходы: / })
  const list = name
    ? screen.getByRole('list', { name: `Подходы: ${name}` })
    : lists.find(l => l.querySelector('[aria-current="step"]')) ?? lists[0]
  return within(list).getAllByRole('listitem')
}
const rowTexts = (name?: string) => rows(name).map(r => r.querySelector('.set-row__value')!.textContent)
const activeIndex = () => rows().findIndex(r => r.getAttribute('aria-current') === 'step')
const check = (n: number) => fireEvent.click(screen.getByRole('button', { name: `Записать подход ${n}` }))
/** The exercise being done: the one with the active row, or else the first unfolded one. */
const heading = () => (document.querySelector('.ex--active .ex__name') ?? document.querySelector('.ex--open .ex__name'))?.textContent
/** The answer to POST …/exercises: the session with every exercise added so far at the end. */
function growing(base: LiveSession, lastFor: (name: string) => LastSets | null = () => lastOf(20, 3)) {
  const added: string[] = []
  return ({ body }: MockRequest): LiveSession => {
    if (!added.includes(body.exercise)) added.push(body.exercise)
    const start = base.exercises.length
    return { ...base, exercises: [...base.exercises, ...added.map((name, i) => exercise(name, { order: start + i + 1, last: lastFor(name) }))] }
  }
}

/** A row of the exercise window: aria-pressed when marked, the number in the order of taps. */
const pickRow = (name: string) =>
  within(screen.getByRole('dialog', { name: 'Добавить упражнение' })).getByRole('button', { name: new RegExp(`^${name}`) })
const pick = (name: string) => fireEvent.click(pickRow(name))
const markOf = (name: string) => (pickRow(name).getAttribute('aria-pressed') === 'true' ? pickRow(name).querySelector('.pick-mark')!.textContent : null)
const search = (text: string) => fireEvent.change(screen.getByLabelText('Поиск упражнения'), { target: { value: text } })
const addButton = () => screen.queryByRole('button', { name: /^Добавить \d+$/ })

/** The header of an exercise: a tap folds or unfolds it. */
const header = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) })
const isOpen = (name: string) => header(name).getAttribute('aria-expanded') === 'true'

describe('Workout screen: rows', () => {
  it('prefills the rows from the last time', () => {
    setup(workout(me()))
    expect(heading()).toBe(CURL)
    expect(screen.getByText('прошлый раз 25.09: 12×10 ×5')).toBeTruthy()
    expect(rowTexts()).toEqual(Array(5).fill('12 × 10'))
    expect(activeIndex()).toBe(0)
  })

  it('first time: five rows of 10 with no weight, ✓ waits for the weight', () => {
    setup(workout(me([exercise(CURL, { last: null })])))
    expect(rowTexts()).toEqual(Array(5).fill('— × 10'))
    const checkButton = screen.getByRole('button', { name: 'Записать подход 1' }) as HTMLButtonElement
    expect(checkButton.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText('Вес, кг'), { target: { value: '7,5' } })
    fireEvent.blur(screen.getByLabelText('Вес, кг'))
    expect(checkButton.disabled).toBe(false)
    expect(rowTexts()).toEqual(Array(5).fill('7,5 × 10'))
  })
})

describe('Workout screen: ✓ records one set', () => {
  it('✓ sends the set and makes the next row active', async () => {
    const { fetchMock } = setup(workout(me()))

    check(1)

    await waitFor(() => expect(within(rows()[0]).getByLabelText('записан')).toBeTruthy())
    const [body] = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')
    expect(body).toEqual({
      client_uid: expect.stringMatching(/^[0-9a-f-]{36}$/), exercise: CURL, set_no: 1,
      weight_kg: 12, per_side: false, reps: 10, side: null, warmup: false,
    })
    expect(activeIndex()).toBe(1)
    expect(screen.getByRole('button', { name: 'Записать подход 2' })).toBeTruthy()

    check(2)
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))
    const second = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')[1]
    expect(second.set_no).toBe(2)
    expect(second.client_uid).not.toBe(body.client_uid)
  })

  it('a changed weight goes to the rows not recorded yet; recorded rows keep theirs', async () => {
    setup(workout(me()))
    check(1)
    await waitFor(() => expect(activeIndex()).toBe(1))

    fireEvent.click(screen.getByRole('button', { name: 'Вес +2,5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Вес +0,5' }))
    expect(rowTexts()).toEqual(['12 × 10', '15 × 10', '15 × 10', '15 × 10', '15 × 10'])

    fireEvent.click(screen.getByRole('button', { name: 'Повторы −1' }))
    expect(rowTexts()).toEqual(['12 × 10', '15 × 9', '15 × 10', '15 × 10', '15 × 10'])  // reps do not carry over

    const weight = screen.getByLabelText('Вес, кг')
    fireEvent.focus(weight)
    fireEvent.change(weight, { target: { value: '16,5' } })
    fireEvent.keyDown(weight, { key: 'Enter' })
    fireEvent.blur(weight)
    expect(rowTexts()).toEqual(['12 × 10', '16,5 × 9', '16,5 × 10', '16,5 × 10', '16,5 × 10'])
  })

  it('«чередовать» switches to the next participant after ✓', async () => {
    const { fetchMock } = setup(workout(me(), client()))
    expect(screen.getByRole('button', { name: '⇄ чередовать' }).getAttribute('aria-pressed')).toBe('true')
    expect(heading()).toBe(CURL)

    check(1)
    expect(heading()).toBe(SQUAT)
    expect(screen.getByRole('button', { name: 'Иван' }).getAttribute('aria-pressed')).toBe('true')
    expect(rowTexts()).toEqual(['60 × 8', '60 × 8', '60 × 8'])

    check(1)
    expect(heading()).toBe(CURL)
    expect(activeIndex()).toBe(1)  // my next set
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/sets')).toHaveLength(1))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/sets')[0]).toMatchObject({ exercise: SQUAT, weight_kg: 60, reps: 8 })

    fireEvent.click(screen.getByRole('button', { name: '⇄ чередовать' }))
    check(2)
    expect(heading()).toBe(CURL)  // alternation is off: stays with me
  })

  it('«Отменить» deletes the set and the row is planned again', async () => {
    const { fetchMock } = setup(workout(me(), client()), { 'DELETE /api/live/sets/900': null })
    check(1)
    expect(heading()).toBe(SQUAT)
    expect(screen.getByRole('status').textContent).toContain('Я: подход 1 записан')

    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }))

    await waitFor(() => expect(requests(fetchMock)).toContain('DELETE /api/live/sets/900'))
    await waitFor(() => expect(heading()).toBe(CURL))  // back where the set was recorded
    expect(activeIndex()).toBe(0)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('«Отменить» disappears after 3 seconds', async () => {
    vi.useFakeTimers()
    try {
      setup(workout(me()))
      check(1)
      expect(screen.getByRole('button', { name: 'Отменить' })).toBeTruthy()
      await vi.advanceTimersByTimeAsync(3000)
      expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a network error marks the row «не сохранено ↻»; a tap repeats the same request', async () => {
    let attempts = 0
    const { fetchMock } = setup(workout(me()), {
      'POST /api/live/sessions/41/sets': (req: MockRequest) => {
        attempts += 1
        if (attempts === 1) throw new TypeError('Failed to fetch')
        return storeSet(req)
      },
    })

    check(1)
    const failed = await screen.findByText('не сохранено ↻')
    expect(activeIndex()).toBe(1)  // the workout goes on

    fireEvent.click(failed.closest('button')!)

    await waitFor(() => expect(within(rows()[0]).getByLabelText('записан')).toBeTruthy())
    const [first, retry] = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')
    expect(retry).toEqual(first)
    expect(screen.queryByText('не сохранено ↻')).toBeNull()
  })
})

describe('Workout screen: rows menu and toggles', () => {
  it('long press: a row becomes a warm-up, or is deleted', async () => {
    const { fetchMock } = setup(workout(me()), { 'PATCH /api/live/sets/900': null, 'DELETE /api/live/sets/900': null })

    fireEvent.contextMenu(rows()[4].querySelector('.set-row__body')!)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Подход 5' })).getByRole('button', { name: 'Удалить' }))
    expect(rows()).toHaveLength(4)

    fireEvent.contextMenu(rows()[0].querySelector('.set-row__body')!)
    fireEvent.click(screen.getByRole('button', { name: 'Разминка' }))
    expect(within(rows()[0]).getByText('разминка')).toBeTruthy()
    check(1)
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(1))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')[0].warmup).toBe(true)

    // a recorded set: warm-up off is a PATCH, delete asks first
    await waitFor(() => expect(within(rows()[0]).getByLabelText('записан')).toBeTruthy())
    fireEvent.contextMenu(rows()[0].querySelector('.set-row__body')!)
    fireEvent.click(screen.getByRole('button', { name: 'Не разминка' }))
    await waitFor(() => expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/900')).toEqual([{ warmup: false }]))

    const confirm = answerConfirm(true)
    fireEvent.contextMenu(rows()[0].querySelector('.set-row__body')!)
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }))
    await waitFor(() => expect(requests(fetchMock)).toContain('DELETE /api/live/sets/900'))
    expect(confirm).toHaveBeenCalledWith('Удалить подход 1 (12×10)? Это нельзя отменить.')
    expect(rows()).toHaveLength(3)
  })

  it('«вес на сторону» shows the total; «по сторонам П/Л» makes pairs with one numbering', async () => {
    const { fetchMock } = setup(workout(me([exercise(CURL, { last: lastOf(25, 2) })])))

    fireEvent.click(screen.getByRole('button', { name: 'вес на сторону' }))
    expect(screen.getByText('= 50 кг всего')).toBeTruthy()
    expect(rowTexts()).toEqual(['25/ст × 10', '25/ст × 10'])

    fireEvent.click(screen.getByRole('button', { name: 'по сторонам П/Л' }))
    expect(rows().map(r => r.querySelector('.set-row__no')!.textContent)).toEqual(['1П', '2Л', '3П', '4Л'])

    check(1)
    check(2)
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets').map(b => [b.set_no, b.side, b.per_side]))
      .toEqual([[1, 'R', true], [2, 'L', true]])
  })

  it('takes «вес на сторону» and sides from the last time', () => {
    const last: LastSets = {
      date: '2026-09-25',
      sets: [
        { weight_kg: 20, per_side: true, reps: 12, side: 'R', warmup: false },
        { weight_kg: 20, per_side: true, reps: 12, side: 'L', warmup: false },
      ],
    }
    setup(workout(me([exercise(CURL, { last })])))
    expect(screen.getByRole('button', { name: 'вес на сторону' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'по сторонам П/Л' }).getAttribute('aria-pressed')).toBe('true')
    expect(rows().map(r => r.querySelector('.set-row__no')!.textContent)).toEqual(['1П', '2Л'])
  })

  it('a recorded set is corrected with a PATCH', async () => {
    const { fetchMock } = setup(workout(me()), { 'PATCH /api/live/sets/900': null })
    check(1)
    await waitFor(() => expect(within(rows()[0]).getByLabelText('записан')).toBeTruthy())

    fireEvent.click(rows()[0].querySelector('.set-row__body')!)
    expect(screen.getByText('Правка подхода 1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Повторы −1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/900')).toEqual([{ weight_kg: 12, reps: 9 }]))
    await waitFor(() => expect(rowTexts()[0]).toBe('12 × 9'))
    expect(rowTexts()[1]).toBe('12 × 10')  // a correction does not carry over
  })
})

describe('Workout screen: exercise marks and list', () => {
  it('effort and note are PATCHed on the exercise', async () => {
    const marked = (fields: object) => ({ ...me(), exercises: [{ ...exercise(CURL), ...fields }] })
    const { fetchMock } = setup(workout(me()), {
      [`PATCH /api/live/sessions/41/exercises/${encodeURIComponent(CURL)}`]: ({ body }: MockRequest) => marked(body),
    })
    const url = `PATCH /api/live/sessions/41/exercises/${encodeURIComponent(CURL)}`

    fireEvent.click(screen.getByRole('button', { name: 'отказ с первого' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'отказ с первого' }).getAttribute('aria-pressed')).toBe('true'))

    fireEvent.click(screen.getByRole('button', { name: 'заметка' }))
    fireEvent.change(screen.getByLabelText('Заметка'), { target: { value: 'локти прижать' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await screen.findByText('локти прижать')

    expect(bodiesOf(fetchMock, url)).toEqual([{ effort: 'fail_first' }, { note: 'локти прижать' }])
  })

  it('«+ упражнение» finds by synonym ignoring case and ё; «Добавить новое» saves name and group', async () => {
    const withExercise = (name: string, group?: string) => ({
      ...me(), exercises: [exercise(CURL), exercise(name, { order: 2, last: null, ...(group ? {} : {}) })],
    })
    const { fetchMock } = setup(workout(me()), {
      'POST /api/live/sessions/41/exercises': ({ body }: MockRequest) => withExercise(body.exercise),
      'POST /api/exercises/custom': ({ body }: MockRequest) => ({ name: body.name, group: body.group, synonyms: [], custom: true }),
    })
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/exercises'))

    fireEvent.click(screen.getByRole('button', { name: '+ упражнение' }))
    search('ФРАНЦУЗСКИЙ')
    pick('Разгибания на блоке')
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))

    await waitFor(() => expect(heading()).toBe('Разгибания на блоке'))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises')).toEqual([{ exercise: 'Разгибания на блоке' }])

    fireEvent.click(screen.getByRole('button', { name: '+ упражнение' }))
    fireEvent.change(screen.getByLabelText('Поиск упражнения'), { target: { value: 'Тяга Ёлкина' } })
    const picker = screen.getByRole('dialog', { name: 'Добавить упражнение' })
    expect(within(picker).queryByRole('button', { name: /Разгибания/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ Добавить новое: «Тяга Ёлкина»' }))
    fireEvent.click(screen.getByRole('button', { name: 'руки' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить и отметить' }))

    // saved and marked, the window is back at the search; nothing is added yet
    expect(await screen.findByLabelText('Поиск упражнения')).toBeTruthy()
    expect(markOf('Тяга Ёлкина')).toBe('✓ 1')
    expect(bodiesOf(fetchMock, 'POST /api/exercises/custom')).toEqual([{ name: 'Тяга Ёлкина', group: 'руки' }])
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))
    await waitFor(() => expect(heading()).toBe('Тяга Ёлкина'))
  })

})

describe('Workout screen: finish', () => {
  it('«Завершить» shows a summary per participant, then finishes the workout', async () => {
    const { fetchMock, onFinished } = setup(workout(me(), client()), { 'POST /api/live/finish': { finished: [41], deleted: [42] } })
    fireEvent.click(screen.getByRole('button', { name: '⇄ чередовать' }))  // stay with me
    check(1)
    check(2)
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))

    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    const summary = screen.getByRole('dialog', { name: 'Завершить тренировку?' })
    expect(within(summary).getByText('1 упражнение · 2 подхода')).toBeTruthy()
    expect(within(summary).getByText('12×10 ×2')).toBeTruthy()
    expect(within(summary).getByText('Иван')).toBeTruthy()
    expect(within(summary).getByText('Нет ни одного подхода — эта тренировка не сохранится.')).toBeTruthy()

    fireEvent.click(within(summary).getByRole('button', { name: 'Завершить' }))
    await waitFor(() => expect(onFinished).toHaveBeenCalled())
    expect(requests(fetchMock)).toContain('POST /api/live/finish')
  })
})

describe('Joint workout: «И <имя> тоже» and whose set it is', () => {
  const TRICEPS = 'Разгибания на блоке'
  const BORIS: LiveSession = { session_id: 43, user: { id: 7, first_name: 'Борис' }, exercises: [exercise('Жим лёжа')] }
  /** Each person's session after the exercise is added: rows come from their own last time. */
  const addedRoutes = {
    'POST /api/live/sessions/41/exercises': ({ body }: MockRequest) =>
      me([exercise(CURL), exercise(body.exercise, { order: 2, last: lastOf(25, 4, 12) })]),
    'POST /api/live/sessions/42/exercises': ({ body }: MockRequest) =>
      client([exercise(SQUAT, { last: lastOf(60, 3, 8) }), exercise(body.exercise, { order: 2, last: lastOf(30, 3, 10) })]),
  }
  const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement

  async function openPicker(fetchMock: ReturnType<typeof mockApi>) {
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/exercises'))
    fireEvent.click(screen.getByRole('button', { name: '+ упражнение' }))
  }

  async function pickTriceps(fetchMock: ReturnType<typeof mockApi>, also: string[] = []) {
    await openPicker(fetchMock)
    search('трицепс')
    pick(TRICEPS)
    for (const name of also) fireEvent.click(box(name))
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))
  }

  it('the exercise goes to the current person only by default', async () => {
    const { fetchMock } = setup(workout(me(), client()), addedRoutes)

    await openPicker(fetchMock)
    search('трицепс')
    pick(TRICEPS)
    expect(box('И Иван тоже').checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))

    await waitFor(() => expect(heading()).toBe(TRICEPS))
    expect(rowTexts()).toEqual(Array(4).fill('25 × 12'))
    expect(requests(fetchMock)).not.toContain('POST /api/live/sessions/42/exercises')
    fireEvent.click(screen.getByRole('button', { name: 'Иван' }))
    expect(heading()).toBe(SQUAT)  // Ivan goes on with his own exercise
  })

  it('«И Иван тоже» adds it to Ivan as well, with rows from his own last time', async () => {
    const { fetchMock } = setup(workout(me(), client()), addedRoutes)

    await pickTriceps(fetchMock, ['И Иван тоже'])

    await waitFor(() => expect(heading()).toBe(TRICEPS))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises')).toEqual([{ exercise: TRICEPS }])
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/exercises')).toEqual([{ exercise: TRICEPS }])

    fireEvent.click(screen.getByRole('button', { name: 'Иван' }))
    expect(heading()).toBe(SQUAT)  // his squat is not finished: he is not pulled out of it
    fireEvent.click(header(TRICEPS))  // added to his list, folded
    expect(rowTexts(TRICEPS)).toEqual(Array(3).fill('30 × 10'))
  })

  it('a participant whose exercise is done moves to the added one', async () => {
    const doneSquat = exercise(SQUAT, {
      last: lastOf(60, 1, 8),
      sets: [{ id: 5, set_no: 1, weight_kg: 60, per_side: false, reps: 8, side: null, warmup: false, rpe: null, client_uid: 'done' }],
    })
    const { fetchMock } = setup(workout(me(), client([doneSquat])), addedRoutes)

    await pickTriceps(fetchMock, ['И Иван тоже'])

    await waitFor(() => expect(heading()).toBe(TRICEPS))
    fireEvent.click(screen.getByRole('button', { name: 'Иван' }))
    expect(heading()).toBe(TRICEPS)
    expect(rowTexts()).toEqual(Array(3).fill('30 × 10'))
  })

  it('the boxes are off every time the window opens', async () => {
    const { fetchMock } = setup(workout(me(), client()))
    await openPicker(fetchMock)
    pick(TRICEPS)
    fireEvent.click(box('И Иван тоже'))
    expect(box('И Иван тоже').checked).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    fireEvent.click(screen.getByRole('button', { name: '+ упражнение' }))
    pick(TRICEPS)

    expect(box('И Иван тоже').checked).toBe(false)
  })

  it('one box per other participant; none when one person trains', async () => {
    const { fetchMock } = setup(workout(me(), client(), BORIS))
    await openPicker(fetchMock)
    pick(TRICEPS)
    expect(screen.getAllByRole('checkbox').map(b => b.closest('label')!.textContent)).toEqual(['И Иван тоже', 'И Борис тоже'])

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    fireEvent.click(screen.getByRole('button', { name: 'Иван' }))
    fireEvent.click(screen.getByRole('button', { name: '+ упражнение' }))
    pick(TRICEPS)
    expect(screen.getAllByRole('checkbox').map(b => b.closest('label')!.textContent)).toEqual(['И я тоже', 'И Борис тоже'])

    cleanup()
    const alone = setup(workout(me()))
    await openPicker(alone.fetchMock)
    pick(TRICEPS)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('no big name above the exercise; the tab and the exercise frame are in the colour of the person', () => {
    setup(workout(me(), client()))
    const root = () => document.querySelector('.live') as HTMLElement
    const colour = () => root().style.getPropertyValue('--person')
    const chipColour = (name: string) => screen.getByRole('button', { name }).style.getPropertyValue('--chip')

    expect(document.querySelector('.live__person')).toBeNull()
    expect(root().classList.contains('live--person')).toBe(true)  // coloured tab and exercise frame
    expect(colour()).toBe(chipColour('Я'))
    expect(chipColour('Иван')).not.toBe(chipColour('Я'))

    check(1)  // alternation moves to Ivan
    expect(colour()).toBe(chipColour('Иван'))

    cleanup()
    setup(workout(me()))
    expect(root().classList.contains('live--person')).toBe(false)  // one person: no colours needed
  })
})

describe('The list of exercises: each folds, the header sums it up', () => {
  const TRICEPS = 'Разгибания на блоке'
  const recordedSet = (id: number, set_no: number) =>
    ({ id, set_no, weight_kg: 12, per_side: false, reps: 10, side: null, warmup: false, rpe: null, client_uid: `s-${id}` })

  it('opens with the first exercise that has sets to do unfolded, the rest folded', () => {
    const doneCurl = exercise(CURL, { last: lastOf(12, 2), sets: [recordedSet(1, 1), recordedSet(2, 2)] })
    setup(workout(me([doneCurl, exercise(SQUAT, { order: 2 }), exercise(TRICEPS, { order: 3 })])))

    expect([CURL, SQUAT, TRICEPS].map(isOpen)).toEqual([false, true, false])
    expect(heading()).toBe(SQUAT)
    expect(screen.queryByRole('button', { name: /‹ пред|след\./ })).toBeNull()  // no prev / next any more
  })

  it('a tap on the header folds and unfolds; several can be open at once', () => {
    setup(workout(me([exercise(CURL), exercise(TRICEPS, { order: 2 })])))
    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([true, false])
    expect(screen.queryByRole('list', { name: `Подходы: ${TRICEPS}` })).toBeNull()

    fireEvent.click(header(TRICEPS))
    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([true, true])
    expect(rowTexts(TRICEPS)).toHaveLength(5)

    fireEvent.click(header(CURL))
    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([false, true])
  })

  it('the header shows recorded / planned, what was recorded and ✓ when everything is in', async () => {
    setup(workout(me([exercise(CURL, { last: lastOf(12, 3) })])))
    const meta = () => header(CURL).querySelector('.ex__meta')!.textContent

    expect(meta()).toBe('0/3')
    check(1)
    check(2)
    expect(meta()).toBe('2/312×10 ×2')
    expect(within(header(CURL)).queryByLabelText('всё записано')).toBeNull()

    check(3)
    await waitFor(() => expect(within(header(CURL)).getByLabelText('всё записано')).toBeTruthy())
    expect(header(CURL).querySelector('.ex__summary')!.textContent).toBe('12×10 ×3')
  })

  it('after the last planned set the exercise folds and the next one unfolds with its first row active', async () => {
    const { fetchMock } = setup(workout(me([exercise(CURL, { last: lastOf(12, 2) }), exercise(TRICEPS, { order: 2, last: lastOf(25, 3, 12) })])))

    check(1)
    check(2)

    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([false, true])
    expect(heading()).toBe(TRICEPS)
    expect(activeIndex()).toBe(0)
    expect(within(screen.getByRole('list', { name: `Подходы: ${TRICEPS}` })).getByRole('button', { name: 'Записать подход 1' })).toBeTruthy()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))
  })

  it('«Отменить» after the last set brings the exercise back unfolded', async () => {
    setup(workout(me([exercise(CURL, { last: lastOf(12, 1) }), exercise(TRICEPS, { order: 2 })])), { 'DELETE /api/live/sets/900': null })
    check(1)
    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([false, true])

    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }))

    await waitFor(() => expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([true, false]))
    expect(heading()).toBe(CURL)
  })

  it('the bin is on the unfolded exercise only; it asks inside the app and removes the exercise with its sets', async () => {
    const remaining = me([exercise(TRICEPS)])
    const { fetchMock } = setup(workout(me([exercise(CURL), exercise(TRICEPS, { order: 2 })])), {
      [`DELETE /api/live/sessions/41/exercises/${encodeURIComponent(CURL)}`]: remaining,
    })
    expect(screen.getAllByRole('button', { name: 'Убрать упражнение' })).toHaveLength(1)  // CURL is open, TRICEPS folded
    check(1)
    await waitFor(() => expect(within(rows(CURL)[0]).getByLabelText('записан')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Убрать упражнение' }))
    const ask = screen.getByRole('dialog', { name: `Убрать «${CURL}» из тренировки?` })
    expect(within(ask).getByText('Записанные подходы (1) тоже удалятся')).toBeTruthy()
    fireEvent.click(within(ask).getByRole('button', { name: 'Отмена' }))
    expect(requests(fetchMock).filter(r => r.startsWith('DELETE'))).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Убрать упражнение' }))
    fireEvent.click(screen.getByRole('button', { name: 'Убрать' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(`^${CURL}`) })).toBeNull())
    expect(requests(fetchMock)).toContain(`DELETE /api/live/sessions/41/exercises/${encodeURIComponent(CURL)}`)
    expect(screen.queryByText(/«Убрать упражнение из тренировки»|убрать упражнение из тренировки/)).toBeNull()
  })

  it('removing an exercise without sets asks without the warning', () => {
    setup(workout(me()))
    fireEvent.click(screen.getByRole('button', { name: 'Убрать упражнение' }))
    const ask = screen.getByRole('dialog', { name: `Убрать «${CURL}» из тренировки?` })
    expect(within(ask).queryByText(/Записанные подходы/)).toBeNull()
  })
})

describe('Deleting the workout without finishing it', () => {
  it('«Удалить тренировку» asks inside the app, deletes and goes back to the start', async () => {
    const { fetchMock, onDeleted, onFinished } = setup(workout(me(), client()), { 'DELETE /api/live': null })
    check(1)  // me
    check(1)  // Ivan
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/sets')).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку' }))
    const ask = screen.getByRole('dialog', { name: 'Удалить тренировку целиком?' })
    expect(within(ask).getByText('Записанные подходы (2) удалятся у всех участников')).toBeTruthy()

    fireEvent.click(within(ask).getByRole('button', { name: 'Отмена' }))
    expect(requests(fetchMock)).not.toContain('DELETE /api/live')

    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }))

    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(requests(fetchMock)).toContain('DELETE /api/live')
    expect(onFinished).not.toHaveBeenCalled()
  })

  it('without recorded sets the question has no warning line', () => {
    setup(workout(me()))
    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку' }))
    expect(within(screen.getByRole('dialog', { name: 'Удалить тренировку целиком?' })).queryByText(/Записанные подходы/)).toBeNull()
  })
})

describe('Several exercises at once: a plan in one window', () => {
  const TRICEPS = 'Разгибания на блоке'
  const BENCH = 'Жим лёжа'
  const ROW = 'Тяга в наклоне'

  async function openPicker(fetchMock: ReturnType<typeof mockApi>) {
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/exercises'))
    fireEvent.click(screen.getByRole('button', { name: '+ упражнение' }))
  }

  it('a tap marks with a number, a second tap unmarks and the numbers move up', async () => {
    const { fetchMock } = setup(workout(me()))
    await openPicker(fetchMock)

    pick(SQUAT)
    pick(BENCH)
    pick(TRICEPS)
    expect([SQUAT, BENCH, TRICEPS].map(markOf)).toEqual(['✓ 1', '✓ 2', '✓ 3'])

    pick(BENCH)
    expect([SQUAT, BENCH, TRICEPS].map(markOf)).toEqual(['✓ 1', null, '✓ 2'])
    expect(pickRow(BENCH).getAttribute('aria-pressed')).toBe('false')
    expect((pickRow(CURL) as HTMLButtonElement).disabled).toBe(true)  // «уже в тренировке»
    expect(requests(fetchMock).filter(r => r.startsWith('POST'))).toEqual([])  // nothing added by a tap
  })

  it('marks survive a new search', async () => {
    const { fetchMock } = setup(workout(me()))
    await openPicker(fetchMock)

    search('жим')
    pick(BENCH)
    search('тяга')
    expect(screen.queryByRole('button', { name: new RegExp(`^${BENCH}`) })).toBeNull()  // not in this search
    pick(ROW)
    expect(screen.getByRole('button', { name: 'Добавить 2' })).toBeTruthy()  // still counts the bench

    search('')
    expect([BENCH, ROW].map(markOf)).toEqual(['✓ 1', '✓ 2'])
  })

  it('«Добавить N»: none at zero, N is right, POSTs go in the order of taps', async () => {
    const { fetchMock } = setup(workout(me()), { 'POST /api/live/sessions/41/exercises': growing(me()) })
    await openPicker(fetchMock)
    expect(addButton()).toBeNull()

    pick(ROW)
    expect(addButton()!.textContent).toBe('Добавить 1')
    pick(BENCH)
    pick(SQUAT)
    expect(addButton()!.textContent).toBe('Добавить 3')

    fireEvent.click(addButton()!)

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Добавить упражнение' })).toBeNull())
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises').map(b => b.exercise)).toEqual([ROW, BENCH, SQUAT])
    expect([...document.querySelectorAll('.ex__name')].map(n => n.textContent)).toEqual([CURL, ROW, BENCH, SQUAT])
  })

  it('«И <имя> тоже» adds every marked exercise to that participant too', async () => {
    const { fetchMock } = setup(workout(me(), client()), {
      'POST /api/live/sessions/41/exercises': growing(me()),
      'POST /api/live/sessions/42/exercises': growing(client()),
    })
    await openPicker(fetchMock)
    pick(BENCH)
    pick(ROW)
    fireEvent.click(screen.getByRole('checkbox', { name: 'И Иван тоже' }))
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 2' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/exercises')).toHaveLength(2))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises').map(b => b.exercise)).toEqual([BENCH, ROW])
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/exercises').map(b => b.exercise)).toEqual([BENCH, ROW])
    fireEvent.click(screen.getByRole('button', { name: 'Иван' }))
    expect([...document.querySelectorAll('.ex__name')].map(n => n.textContent)).toEqual([SQUAT, BENCH, ROW])
  })

  it('one marked: the current person moves to it, as before', async () => {
    const { fetchMock } = setup(workout(me()), { 'POST /api/live/sessions/41/exercises': growing(me()) })
    await openPicker(fetchMock)
    pick(BENCH)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))

    await waitFor(() => expect(heading()).toBe(BENCH))
  })

  it('several marked with an exercise in progress: the current person stays, the new ones wait folded', async () => {
    const { fetchMock } = setup(workout(me()), { 'POST /api/live/sessions/41/exercises': growing(me()) })
    await openPicker(fetchMock)
    pick(BENCH)
    pick(ROW)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 2' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Добавить упражнение' })).toBeNull())
    expect(heading()).toBe(CURL)
    expect([CURL, BENCH, ROW].map(isOpen)).toEqual([true, false, false])
  })

  it('several marked in an empty workout: the current person moves to the first', async () => {
    const empty = me([])
    const { fetchMock } = setup(workout(empty), { 'POST /api/live/sessions/41/exercises': growing(empty) })
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/exercises'))
    fireEvent.click(screen.getByRole('button', { name: '+ Добавить упражнение' }))
    pick(BENCH)
    pick(ROW)
    pick(SQUAT)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 3' }))

    await waitFor(() => expect(heading()).toBe(BENCH))
    expect([BENCH, ROW, SQUAT].map(isOpen)).toEqual([true, false, false])
  })

  it('an error on the second of three: the first is added, the second and third stay marked, the window stays', async () => {
    let calls = 0
    const grow = growing(me())
    const { fetchMock } = setup(workout(me()), {
      'POST /api/live/sessions/41/exercises': (req: MockRequest) => {
        calls += 1
        return calls === 2 ? new Response('database is locked', { status: 503 }) : grow(req)
      },
    })
    await openPicker(fetchMock)
    pick(BENCH)
    pick(ROW)
    pick(SQUAT)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 3' }))

    const dialog = screen.getByRole('dialog', { name: 'Добавить упражнение' })
    expect((await within(dialog).findByRole('alert')).textContent).toContain('503')
    expect([BENCH, ROW, SQUAT].map(markOf)).toEqual([null, '✓ 1', '✓ 2'])
    expect(within(pickRow(BENCH)).getByText('уже в тренировке')).toBeTruthy()  // the first went in
    expect(screen.getByRole('button', { name: 'Добавить 2' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Добавить 2' }))  // another try

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Добавить упражнение' })).toBeNull())
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises').map(b => b.exercise)).toEqual([BENCH, ROW, ROW, SQUAT])
    expect([...document.querySelectorAll('.ex__name')].map(n => n.textContent)).toEqual([CURL, BENCH, ROW, SQUAT])
  })

  it('✕ closes the window without adding anything', async () => {
    const { fetchMock } = setup(workout(me()))
    await openPicker(fetchMock)
    pick(BENCH)
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))

    expect(screen.queryByRole('dialog', { name: 'Добавить упражнение' })).toBeNull()
    expect(requests(fetchMock).filter(r => r.startsWith('POST'))).toEqual([])
  })
})

describe('Moving exercises by the handle', () => {
  const BENCH = 'Жим лёжа'
  afterEach(() => vi.restoreAllMocks())
  const three = () => me([exercise(CURL, { order: 1 }), exercise(SQUAT, { order: 2 }), exercise(BENCH, { order: 3 })])

  /** jsdom lays nothing out: every exercise is 60 px tall with 8 px between them, from y = 100. */
  function layOut() {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const i = this.classList.contains('ex') ? [...this.parentElement!.children].indexOf(this) : -1
      const top = i >= 0 ? 100 + i * 68 : 0
      const height = i >= 0 ? 60 : 0
      return { top, bottom: top + height, height, left: 0, right: 360, width: 360, x: 0, y: top, toJSON: () => ({}) } as DOMRect
    })
  }

  const names = () => [...document.querySelectorAll('.ex__name')].map(n => n.textContent)
  const section = (name: string) => header(name).closest('section')!
  const handle = (name: string) => within(section(name)).getByRole('button', { name: 'Переместить упражнение' })
  /** The answer to PUT …/exercises: the session in the order sent. */
  const reordered = (base: LiveSession) => ({ body }: MockRequest): LiveSession => ({
    ...base, exercises: (body as string[]).map((n, i) => ({ ...base.exercises.find(e => e.exercise === n)!, order: i + 1 })),
  })

  function dragBy(name: string, dy: number) {
    const from = 130 + names().indexOf(name) * 68
    fireEvent.pointerDown(handle(name), { pointerId: 7, clientY: from, button: 0 })
    fireEvent.pointerMove(handle(name), { pointerId: 7, clientY: from + dy })
  }
  const drop = (name: string) => fireEvent.pointerUp(handle(name), { pointerId: 7 })

  it('every exercise has a handle on the right of its header, folded or not', () => {
    setup(workout(three()))
    for (const name of [CURL, SQUAT, BENCH]) {
      const buttons = within(section(name).querySelector('.ex__head') as HTMLElement).getAllByRole('button')
      expect(buttons[buttons.length - 1].getAttribute('aria-label')).toBe('Переместить упражнение')
      expect(handle(name).tagName).toBe('BUTTON')
      expect(handle(name).querySelector('svg')).toBeTruthy()
    }
    expect(isOpen(CURL)).toBe(true)  // the bin stays on the unfolded one, left of the handle
    expect(within(section(CURL)).getByRole('button', { name: 'Убрать упражнение' })).toBeTruthy()
  })

  it('dragging moves the exercise; one PUT with the whole order when let go; nothing else is reset', async () => {
    const { fetchMock } = setup(workout(three()), { 'PUT /api/live/sessions/41/exercises': reordered(three()) })
    layOut()
    check(1)
    await waitFor(() => expect(activeIndex()).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: 'Вес +2,5' }))  // typed in the dock, not recorded
    expect(rowTexts(CURL)).toEqual(['12 × 10', '14,5 × 10', '14,5 × 10', '14,5 × 10', '14,5 × 10'])

    dragBy(CURL, 150)  // past the middles of the two below
    expect(section(CURL).classList.contains('ex--dragging')).toBe(true)  // travels as its header only
    expect(section(CURL).style.transform).toBe('translateY(150px)')
    expect(section(SQUAT).style.transform).toBe('translateY(-68px)')  // the others step aside
    expect(requests(fetchMock)).not.toContain('PUT /api/live/sessions/41/exercises')  // not while dragging
    drop(CURL)

    expect(names()).toEqual([SQUAT, BENCH, CURL])  // on the screen at once
    expect(section(CURL).style.transform).toBe('')
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/41/exercises')).toEqual([[SQUAT, BENCH, CURL]]))
    expect(heading()).toBe(CURL)  // still the current exercise
    expect(activeIndex()).toBe(1)  // and the same active row
    expect(rowTexts(CURL)).toEqual(['12 × 10', '14,5 × 10', '14,5 × 10', '14,5 × 10', '14,5 × 10'])
    expect((screen.getByLabelText('Вес, кг') as HTMLInputElement).value).toBe('14,5')
    expect([isOpen(CURL), isOpen(SQUAT), isOpen(BENCH)]).toEqual([true, false, false])
  })

  it('an exercise with recorded sets moves up as well', async () => {
    const withSets = me([
      exercise(SQUAT, { order: 1 }), exercise(CURL, { order: 2 }), exercise(BENCH, { order: 3 }),
    ])
    const { fetchMock } = setup(workout(withSets), { 'PUT /api/live/sessions/41/exercises': reordered(withSets) })
    layOut()
    check(1)  // a set of Присед
    await waitFor(() => expect(within(rows(SQUAT)[0]).getByLabelText('записан')).toBeTruthy())

    dragBy(SQUAT, 80)
    drop(SQUAT)

    expect(names()).toEqual([CURL, SQUAT, BENCH])
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/41/exercises')).toEqual([[CURL, SQUAT, BENCH]]))
    expect(within(rows(SQUAT)[0]).getByLabelText('записан')).toBeTruthy()
  })

  it('an error puts the order back and says so', async () => {
    setup(workout(three()), { 'PUT /api/live/sessions/41/exercises': () => new Response('db locked', { status: 500 }) })
    layOut()

    dragBy(BENCH, -140)
    drop(BENCH)
    expect(names()).toEqual([BENCH, CURL, SQUAT])

    expect((await screen.findByRole('alert')).textContent).toMatch(/^Порядок не сохранился, вернул как было/)
    expect(names()).toEqual([CURL, SQUAT, BENCH])
    expect(heading()).toBe(CURL)
  })

  it('a drag that ends where it started, or is cancelled, sends nothing', () => {
    const { fetchMock } = setup(workout(three()))
    layOut()

    dragBy(SQUAT, 20)
    drop(SQUAT)
    dragBy(SQUAT, 150)
    fireEvent.pointerCancel(handle(SQUAT), { pointerId: 7 })

    expect(names()).toEqual([CURL, SQUAT, BENCH])
    expect(requests(fetchMock)).not.toContain('PUT /api/live/sessions/41/exercises')
  })

  it('↑ and ↓ on the focused handle move the exercise by one place', async () => {
    const { fetchMock } = setup(workout(three()), { 'PUT /api/live/sessions/41/exercises': reordered(three()) })

    handle(SQUAT).focus()
    fireEvent.keyDown(handle(SQUAT), { key: 'ArrowUp' })
    expect(names()).toEqual([SQUAT, CURL, BENCH])
    expect(document.activeElement).toBe(handle(SQUAT))
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/41/exercises')).toHaveLength(1))

    fireEvent.keyDown(handle(SQUAT), { key: 'ArrowUp' })  // already first
    fireEvent.keyDown(handle(CURL), { key: 'ArrowDown' })
    fireEvent.keyDown(handle(CURL), { key: 'ArrowDown' })  // already last
    expect(names()).toEqual([SQUAT, BENCH, CURL])
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/41/exercises')).toEqual([
      [SQUAT, CURL, BENCH], [SQUAT, BENCH, CURL],
    ]))
    expect(screen.getByText(`${CURL}: 3 из 3`)).toBeTruthy()  // said to a screen reader
  })

  it('a tap on the header still folds and unfolds; the handle does neither', () => {
    setup(workout(three()))

    fireEvent.click(handle(CURL))
    expect(isOpen(CURL)).toBe(true)
    fireEvent.click(header(CURL))
    expect(isOpen(CURL)).toBe(false)
    fireEvent.click(handle(SQUAT))
    expect(isOpen(SQUAT)).toBe(false)
    fireEvent.click(header(SQUAT))
    expect(isOpen(SQUAT)).toBe(true)
  })

  it('in a joint workout only the open tab is reordered', async () => {
    const ivan = client([exercise(SQUAT, { order: 1 }), exercise(BENCH, { order: 2 })])
    const { fetchMock } = setup(workout(three(), ivan), { 'PUT /api/live/sessions/42/exercises': reordered(ivan) })
    layOut()
    fireEvent.click(screen.getByRole('button', { name: 'Иван' }))

    dragBy(BENCH, -80)
    drop(BENCH)

    expect(names()).toEqual([BENCH, SQUAT])
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/42/exercises')).toEqual([[BENCH, SQUAT]]))
    expect(requests(fetchMock).filter(r => r.startsWith('PUT'))).toEqual(['PUT /api/live/sessions/42/exercises'])
    fireEvent.click(screen.getByRole('button', { name: 'Я' }))
    expect(names()).toEqual([CURL, SQUAT, BENCH])
  })
})
