import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LastSets, LiveExercise, LiveSession, LiveWorkout as Live } from '../../api/types'
import { answerConfirm, bodiesOf, mockApi, requests, type MockRequest, type Route } from '../../test/mockApi'
import LiveWorkout, { shortNames } from './LiveWorkout'

const CURL = 'Подъём гантелей на бицепс'
const SQUAT = 'Присед'
const TRICEPS = 'Разгибания на блоке'
const BENCH = 'Жим лёжа'
const ROW = 'Тяга в наклоне'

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
  format: 'trena-exercises', version: 1, groups: ['ноги', 'грудь', 'спина', 'руки'],
  exercises: [
    { name: SQUAT, group: 'ноги', synonyms: ['приседания', 'squat'], custom: false },
    { name: CURL, group: 'руки', synonyms: ['бицепс на скамье'], custom: false },
    { name: TRICEPS, group: 'руки', synonyms: ['трицепс на блоке', 'французский жим на блоке'], custom: false },
    { name: BENCH, group: 'грудь', synonyms: ['жим штанги лёжа'], custom: false },
    { name: ROW, group: 'спина', synonyms: ['тяга штанги в наклоне'], custom: false },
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

// ── The scoreboard ──────────────────────────────────────────────────────
/** The board of whoever's turn it is (the waiting one is a button). */
const board = () => document.querySelector('section.lb') as HTMLElement
const heading = () => board().querySelector('.lb-ex')?.textContent
/** «12 × 10» as the scoreboard shows it (a point in fractions). */
const shown = () => {
  const weight = board().querySelector('.lb-w .sr-only')!.textContent!.replace(' кг', '')
  const reps = board().querySelector('.lb-r')!.getAttribute('aria-label')!.replace(' повторов', '')
  return `${weight} × ${reps}`
}
const recordButton = () => screen.getByRole('button', { name: /^Записать подход/ }) as HTMLButtonElement
const record = () => fireEvent.click(recordButton())
const chipNames = () => [...document.querySelectorAll('.lw-chip:not(.lw-chip--plan)')]
  .map(c => c.getAttribute('aria-label')!.replace(/ \d+\/\d+$/, ''))
const chip = (name: string) => [...document.querySelectorAll('.lw-chip')].find(c => c.getAttribute('aria-label')?.startsWith(`${name} `)) as HTMLElement

// ── «План» ──────────────────────────────────────────────────────────────
const openPlan = () => fireEvent.click(screen.getByRole('button', { name: 'Весь план' }))
const planSheet = () => screen.getByRole('dialog', { name: 'План' })
const closeSheet = () => { const scrims = document.querySelectorAll('.t-scrim'); fireEvent.click(scrims[scrims.length - 1]) }
const toggle = (name: string) => within(planSheet()).getByRole('button', { name: new RegExp(`^${name}`) })
const isOpen = (name: string) => toggle(name).getAttribute('aria-expanded') === 'true'
const rows = (name: string) => within(screen.getByRole('list', { name: `Подходы: ${name}` })).getAllByRole('listitem')
const rowTexts = (name: string) => rows(name).map(r => r.querySelector('.sr__value')!.textContent)
const rowBody = (name: string, i: number) => rows(name)[i].querySelector('.sr__body') as HTMLElement
/** A long press as Android does it: the finger goes down, then the context menu. */
function longPress(el: HTMLElement) {
  fireEvent.pointerDown(el)
  fireEvent.contextMenu(el)
}
const currentRow = (name: string) => rows(name).findIndex(r => r.getAttribute('aria-current') === 'step')

// ── The window of exercises ─────────────────────────────────────────────
const picker = () => screen.getByRole('dialog', { name: 'Добавить упражнения' })
const pickRow = (name: string) => within(picker()).getByRole('button', { name: new RegExp(`^${name}`) })
const pick = (name: string) => fireEvent.click(pickRow(name))
const markOf = (name: string) => (pickRow(name).getAttribute('aria-pressed') === 'true' ? pickRow(name).querySelector('.pick-ord')!.textContent : null)
const search = (text: string) => fireEvent.change(screen.getByLabelText('Поиск упражнения'), { target: { value: text } })
const addButton = () => screen.queryByRole('button', { name: /^Добавить \d+$/ })

/** The answer to POST …/exercises: the session with every exercise added so far at the end. */
function growing(base: LiveSession, lastFor: (name: string) => LastSets | null = () => lastOf(20, 3)) {
  const added: string[] = []
  return ({ body }: MockRequest): LiveSession => {
    if (!added.includes(body.exercise)) added.push(body.exercise)
    const start = base.exercises.length
    return { ...base, exercises: [...base.exercises, ...added.map((name, i) => exercise(name, { order: start + i + 1, last: lastFor(name) }))] }
  }
}

async function openPicker(fetchMock: ReturnType<typeof mockApi>) {
  await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/exercises'))
  openPlan()
  fireEvent.click(within(planSheet()).getByRole('button', { name: 'упражнение' }))
}

describe('The scoreboard', () => {
  it('shows the next set from the last time: the weight, × reps, the heaviest set of last time', () => {
    setup(workout(me()))
    expect(heading()).toBe(CURL)
    expect(screen.getByText('прошлый раз 12 × 10')).toBeTruthy()
    expect(shown()).toBe('12 × 10')
    expect(recordButton().textContent).toBe('Записать подход 1')

    openPlan()
    expect(rowTexts(CURL)).toEqual(Array(5).fill('12×10'))
  })

  it('«прошлый раз» is the heaviest working set of the last workout, not a record', () => {
    const last: LastSets = {
      date: '2026-09-25',
      sets: [
        { weight_kg: 20, per_side: false, reps: 10, side: null, warmup: true },
        { weight_kg: 50, per_side: false, reps: 8, side: null, warmup: false },
        { weight_kg: 55, per_side: false, reps: 6, side: null, warmup: false },
      ],
    }
    setup(workout(me([exercise(SQUAT, { last })])))
    expect(screen.getByText('прошлый раз 55 × 6')).toBeTruthy()
    expect(shown()).toBe('20 × 10')  // the first set to do is the warm-up, as last time
  })

  it('first time: no weight, «Записать» waits for it; «кг…» types it in', () => {
    setup(workout(me([exercise(CURL, { last: null })])))
    expect(screen.getByText('впервые — введи вес')).toBeTruthy()
    expect(recordButton().disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Ввести вес' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Вес, кг' }), { target: { value: '7,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }))

    expect(recordButton().disabled).toBe(false)
    expect(shown()).toBe('7.5 × 10')
    openPlan()
    expect(rowTexts(CURL)).toEqual(Array(5).fill('7.5×10'))
  })

  it('first time: «Свой вес» puts 0 kg — pull-ups need no typing', () => {
    setup(workout(me([exercise(CURL, { last: null })])))
    fireEvent.click(screen.getByRole('button', { name: 'Свой вес' }))
    expect(recordButton().disabled).toBe(false)
    expect(shown()).toBe('0 × 10')
    expect(screen.queryByRole('button', { name: 'Свой вес' })).toBeNull()  // asked once, then gone
  })

  it('«повт…» types the reps in: twenty is one number, not twenty taps', () => {
    setup(workout(me()))
    fireEvent.click(screen.getByRole('button', { name: 'Ввести повторы' }))
    const field = screen.getByRole('textbox', { name: 'Повторы' })
    fireEvent.change(field, { target: { value: '2,5' } })
    expect((screen.getByRole('button', { name: 'Готово' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(field, { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }))
    expect(shown()).toBe('12 × 20')
  })

  it('no «вес на сторону»: an older per-side weight comes as the full weight, new sets go per_side: false', async () => {
    const last: LastSets = {
      date: '2026-09-25',
      sets: [{ weight_kg: 20, per_side: true, reps: 12, side: null, warmup: false }],
    }
    const { fetchMock } = setup(workout(me([exercise(CURL, { last })])))
    expect(screen.queryByRole('button', { name: /на сторону/ })).toBeNull()
    expect(shown()).toBe('40 × 12')
    expect(screen.getByText('прошлый раз 40 × 12')).toBeTruthy()

    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(1))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')[0]).toMatchObject({ weight_kg: 40, per_side: false })
  })

  it('the header: the muscle groups and the time in the gym; the row of exercises with recorded / planned', () => {
    vi.setSystemTime(new Date('2026-10-04T16:13:00Z'))
    try {
      setup(workout(me([exercise(CURL), exercise(SQUAT, { order: 2 })])))
    } finally {
      vi.useRealTimers()
    }
    expect(screen.getByRole('timer').getAttribute('aria-label')).toBe('0:41 в зале')
    expect(chipNames()).toEqual([CURL, SQUAT])
    expect(chip(CURL).getAttribute('aria-current')).toBe('true')
    expect(chip(SQUAT).textContent).toBe('Присед 0/5')
  })

  it('short names in the row tell the exercises apart', () => {
    expect(shortNames(['Румынская тяга', 'Подъём на носки', 'Подъём ног в висе', 'Присед'])).toEqual({
      'Румынская тяга': 'Румынская', 'Подъём на носки': 'Подъём на носки', 'Подъём ног в висе': 'Подъём ног', 'Присед': 'Присед',
    })
  })
})

describe('Recording a set', () => {
  it('«Записать подход» sends the set and the next one goes on the scoreboard', async () => {
    const { fetchMock } = setup(workout(me()))

    record()

    const [body] = await waitFor(() => {
      const sent = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')
      expect(sent).toHaveLength(1)
      return sent
    })
    expect(body).toEqual({
      client_uid: expect.stringMatching(/^[0-9a-f-]{36}$/), exercise: CURL, set_no: 1,
      weight_kg: 12, per_side: false, reps: 10, side: null, warmup: false, effort: null, note: null,
    })
    expect(recordButton().textContent).toBe('Записать подход 2')
    expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull()  // no «Отменить» after a set
    expect(chip(CURL).textContent).toBe('Подъём 1/5')

    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))
    const second = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')[1]
    expect(second.set_no).toBe(2)
    expect(second.client_uid).not.toBe(body.client_uid)
  })

  it('a changed weight goes to the sets not recorded yet; recorded ones keep theirs; reps do not carry over', async () => {
    setup(workout(me()))
    record()
    fireEvent.click(screen.getByRole('button', { name: 'Вес +2,5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Вес +0,5' }))
    expect(shown()).toBe('15 × 10')
    fireEvent.click(screen.getByRole('button', { name: 'Повторы −1' }))
    expect(shown()).toBe('15 × 9')

    openPlan()
    expect(rowTexts(CURL)).toEqual(['12×10', '15×9', '15×10', '15×10', '15×10'])
  })

  it('«по очереди» switches to the other person after a set; off — stays', async () => {
    const { fetchMock } = setup(workout(me(), client()))
    expect(screen.getByRole('button', { name: 'по очереди' }).getAttribute('aria-pressed')).toBe('true')
    expect(board().getAttribute('aria-label')).toBe('Тренер: ход')
    expect(screen.getByRole('button', { name: 'Иван: ждёт' })).toBeTruthy()

    record()
    expect(board().getAttribute('aria-label')).toBe('Иван: ход')
    expect(heading()).toBe(SQUAT)
    expect(shown()).toBe('60 × 8')

    record()
    expect(heading()).toBe(CURL)
    expect(recordButton().textContent).toBe('Записать подход 2')  // my next set
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/sets')).toHaveLength(1))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/sets')[0]).toMatchObject({ exercise: SQUAT, weight_kg: 60, reps: 8 })

    fireEvent.click(screen.getByRole('button', { name: 'по очереди' }))
    record()
    expect(heading()).toBe(CURL)  // alternation is off: stays with me
  })

  it('a tap on the waiting card makes it that person\'s turn', () => {
    setup(workout(me(), client()))
    fireEvent.click(screen.getByRole('button', { name: 'Иван: ждёт' }))
    expect(board().getAttribute('aria-label')).toBe('Иван: ход')
    expect(chipNames()).toEqual([SQUAT])  // the row of exercises is his
  })

  it('«назад»: the set before the one on the scoreboard, to fix it; again — the one before that', async () => {
    const { fetchMock } = setup(workout(me()), { 'PATCH /api/live/sets/901': ({ body }: MockRequest) => ({ id: 901, ...body }) })
    const back = () => screen.getByRole('button', { name: /^Прошлый подход/ }) as HTMLButtonElement
    expect(back().disabled).toBe(true)  // nothing recorded yet
    record()
    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))

    fireEvent.click(back())
    expect(screen.getByText('правка подхода 2')).toBeTruthy()
    fireEvent.click(back())
    expect(screen.getByText('правка подхода 1')).toBeTruthy()
    expect(back().disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }))
    fireEvent.click(back())
    fireEvent.click(screen.getByRole('button', { name: 'Повторы +1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить подход 2' }))
    await waitFor(() => expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/901')).toEqual([{ weight_kg: 12, reps: 11, per_side: false }]))
    expect(recordButton().textContent).toBe('Записать подход 3')
  })

  it('no connection: the set is recorded on the phone and goes to the server once there is one', async () => {
    let online = false
    const { fetchMock } = setup(workout(me()), {
      'POST /api/live/sessions/41/sets': (req: MockRequest) => {
        if (!online) throw new TypeError('Failed to fetch')
        return storeSet(req)
      },
    })

    record()
    expect(await screen.findByText('Нет связи · не отправлено: 1')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()  // not an error: it will go by itself
    expect(recordButton().textContent).toBe('Записать подход 2')  // the workout goes on
    record()
    await waitFor(() => expect(screen.getByText('Нет связи · не отправлено: 2')).toBeTruthy())
    openPlan()
    expect(within(rows(CURL)[1]).getByLabelText('сохраняется')).toBeTruthy()
    closeSheet()
    // «Завершить» counts what is recorded on the phone, not only what reached the server
    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    const summary = screen.getByRole('dialog', { name: 'Завершить тренировку?' })
    expect(within(summary).queryByText(/эта тренировка не сохранится/)).toBeNull()
    expect(within(summary).getByText(/2 подхода ещё отправляются/)).toBeTruthy()
    expect(within(summary).queryByText('не начато')).toBeNull()
    fireEvent.click(within(summary).getByRole('button', { name: 'Вернуться к тренировке' }))

    online = true
    window.dispatchEvent(new Event('online'))

    await waitFor(() => expect(screen.queryByText(/Нет связи/)).toBeNull())
    const sent = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')
    expect(sent.map(b => b.set_no)).toEqual([1, 1, 1, 2])  // the first tries, then both in order
    expect(sent[2].client_uid).toBe(sent[0].client_uid)  // the same set, stored once
    openPlan()
    expect(within(rows(CURL)[1]).getByLabelText('записан')).toBeTruthy()
  })

  it('sets left unsent when the app was closed are on the screen again and go out', async () => {
    const queued = {
      client_uid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', exercise: CURL, set_no: 1, weight_kg: 14,
      per_side: false, reps: 9, side: null, warmup: false, effort: null, note: null,
    }
    localStorage.setItem('trena-outbox-v1', JSON.stringify([
      { id: queued.client_uid, method: 'POST', path: '/api/live/sessions/41/sets', body: queued, createdAt: 1 },
    ]))
    vi.resetModules()
    const { outbox } = await import('../../lib/outbox')
    const { default: Screen } = await import('./LiveWorkout')
    const fetchMock = mockApi({ '/api/exercises': DICTIONARY, 'POST /api/live/sessions/41/sets': storeSet })
    render(<Screen initial={workout(me())} meId={1} onClose={() => {}} onFinished={() => {}} onDeleted={() => {}} />)

    expect(recordButton().textContent).toBe('Записать подход 2')
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toEqual([queued]))
    outbox.reset()
  })

  it('an edit of a set still waiting goes in that set\'s own request, not in a PATCH', async () => {
    let online = false
    const { fetchMock } = setup(workout(me()), {
      'POST /api/live/sessions/41/sets': (req: MockRequest) => {
        if (!online) throw new TypeError('Failed to fetch')
        return storeSet(req)
      },
    })
    record()
    await screen.findByText('Нет связи · не отправлено: 1')
    fireEvent.click(screen.getByRole('button', { name: /^Прошлый подход/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Повторы +1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить подход 1' }))
    expect(recordButton().textContent).toBe('Записать подход 2')  // no waiting

    online = true
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(screen.queryByText(/Нет связи/)).toBeNull())
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets').slice(-1)[0]).toMatchObject({ reps: 11 })
    expect(requests(fetchMock).some(r => r.startsWith('PATCH'))).toBe(false)
  })

  it('the server refuses a set: «Подход 1 не сохранён» with «Повторить», which repeats the same request', async () => {
    let attempts = 0
    const { fetchMock } = setup(workout(me()), {
      'POST /api/live/sessions/41/sets': (req: MockRequest) => {
        attempts += 1
        if (attempts === 1) return new Response('{"detail": "conflict"}', { status: 409 })
        return storeSet(req)
      },
    })

    record()
    expect(await screen.findByText('Подход 1 не сохранён')).toBeTruthy()
    expect(recordButton().textContent).toBe('Записать подход 2')  // the workout goes on
    openPlan()
    expect(within(rows(CURL)[0]).getByText('не сохранено · повторить')).toBeTruthy()
    closeSheet()

    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))

    await waitFor(() => expect(screen.queryByText('Подход 1 не сохранён')).toBeNull())
    const [first, retry] = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')
    expect(retry).toEqual(first)
    openPlan()
    expect(within(rows(CURL)[0]).getByLabelText('записан')).toBeTruthy()
  })

  it('after the last planned set the next exercise with sets to do goes on the scoreboard', async () => {
    const { fetchMock } = setup(workout(me([exercise(CURL, { last: lastOf(12, 2) }), exercise(TRICEPS, { order: 2, last: lastOf(25, 3, 12) })])))

    record()
    record()

    expect(heading()).toBe(TRICEPS)
    expect(shown()).toBe('25 × 12')
    expect(recordButton().textContent).toBe('Записать подход 1')
    expect(chip(CURL).querySelector('span')!.style.color).toBe('var(--green)')  // 2/2 in green
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))
  })

  it('«назад» after the last set of an exercise goes back to that exercise', () => {
    setup(workout(me([exercise(CURL, { last: lastOf(12, 1) }), exercise(TRICEPS, { order: 2 })])))
    record()
    expect(heading()).toBe(TRICEPS)

    fireEvent.click(screen.getByRole('button', { name: /^Прошлый подход/ }))

    expect(heading()).toBe(CURL)
    expect(screen.getByText('правка подхода 1')).toBeTruthy()
  })

  it('a chip in the row puts that exercise on the scoreboard; all done — «Ещё подход»', () => {
    const doneSquat = exercise(SQUAT, {
      last: lastOf(60, 1, 8),
      sets: [{ id: 5, set_no: 1, weight_kg: 60, per_side: false, reps: 8, side: null, warmup: false, rpe: null, client_uid: 'done' }],
    })
    setup(workout(me([exercise(CURL), { ...doneSquat, order: 2 }])))
    fireEvent.click(chip(SQUAT))
    expect(heading()).toBe(SQUAT)
    fireEvent.click(screen.getByRole('button', { name: 'Ещё подход' }))
    expect(recordButton().textContent).toBe('Записать подход 2')
  })
})

describe('«План»: the whole workout in a sheet', () => {
  it('opens with the exercise on the scoreboard unfolded; a tap folds and unfolds, unfolding puts it on the scoreboard', () => {
    setup(workout(me([exercise(CURL), exercise(TRICEPS, { order: 2 })])))
    openPlan()
    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([true, false])
    expect(currentRow(CURL)).toBe(0)
    expect(within(toggle(TRICEPS)).getByLabelText('записано 0 из 5')).toBeTruthy()

    fireEvent.click(toggle(TRICEPS))
    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([true, true])
    expect(heading()).toBe(TRICEPS)

    fireEvent.click(toggle(CURL))
    expect([isOpen(CURL), isOpen(TRICEPS)]).toEqual([false, true])
  })

  it('opens with the first exercise that has sets to do', () => {
    const recordedSet = (id: number, set_no: number) =>
      ({ id, set_no, weight_kg: 12, per_side: false, reps: 10, side: null, warmup: false, rpe: null, client_uid: `s-${id}` })
    const doneCurl = exercise(CURL, { last: lastOf(12, 2), sets: [recordedSet(1, 1), recordedSet(2, 2)] })
    setup(workout(me([doneCurl, exercise(SQUAT, { order: 2 }), exercise(TRICEPS, { order: 3 })])))

    expect(heading()).toBe(SQUAT)
    openPlan()
    expect([CURL, SQUAT, TRICEPS].map(isOpen)).toEqual([false, true, false])
    expect(within(toggle(CURL)).getByLabelText('записано 2 из 2').classList.contains('is-done')).toBe(true)
  })

  it('long press: a set becomes a warm-up, or is deleted; a recorded one asks first', async () => {
    const { fetchMock } = setup(workout(me()), { 'PATCH /api/live/sets/900': null, 'DELETE /api/live/sets/900': null })
    openPlan()

    longPress(rowBody(CURL, 4))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Подход 5' })).getByRole('button', { name: 'Удалить' }))
    expect(rows(CURL)).toHaveLength(4)

    longPress(rowBody(CURL, 0))
    fireEvent.click(screen.getByRole('button', { name: 'Разминка' }))
    expect(within(rows(CURL)[0]).getByText('разминка')).toBeTruthy()
    closeSheet()
    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(1))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')[0].warmup).toBe(true)

    openPlan()
    await waitFor(() => expect(within(rows(CURL)[0]).getByLabelText('записан')).toBeTruthy())
    longPress(rowBody(CURL, 0))
    fireEvent.click(screen.getByRole('button', { name: 'Не разминка' }))
    await waitFor(() => expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/900')).toEqual([{ warmup: false }]))

    const confirm = answerConfirm(true)
    longPress(rowBody(CURL, 0))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }))
    await waitFor(() => expect(requests(fetchMock)).toContain('DELETE /api/live/sets/900'))
    expect(confirm).toHaveBeenCalledWith('Удалить подход 1 (12 × 10)? Это нельзя отменить.')
    expect(rows(CURL)).toHaveLength(3)
  })

  it('a recorded set on the scoreboard to be edited has «Удалить» — no long press to find', async () => {
    const { fetchMock } = setup(workout(me()), { 'DELETE /api/live/sets/900': null })
    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(1))
    openPlan()
    await waitFor(() => expect(within(rows(CURL)[0]).getByLabelText('записан')).toBeTruthy())
    fireEvent.click(rowBody(CURL, 0))
    expect(screen.getByText('Правка подхода 1')).toBeTruthy()

    const confirm = answerConfirm(true)
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }))
    await waitFor(() => expect(requests(fetchMock)).toContain('DELETE /api/live/sets/900'))
    expect(confirm).toHaveBeenCalledWith('Удалить подход 1 (12 × 10)? Это нельзя отменить.')
    expect(screen.queryByText('Правка подхода 1')).toBeNull()
  })

  it('a recorded set tapped in the plan is corrected on the scoreboard and PATCHed', async () => {
    const { fetchMock } = setup(workout(me()), { 'PATCH /api/live/sets/900': null })
    record()
    openPlan()
    await waitFor(() => expect(within(rows(CURL)[0]).getByLabelText('записан')).toBeTruthy())

    fireEvent.click(rowBody(CURL, 0))
    expect(screen.queryByRole('dialog', { name: 'План' })).toBeNull()
    expect(screen.getByText('Правка подхода 1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Повторы −1' }))
    expect(shown()).toBe('12 × 9')
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить подход 1' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/900')).toEqual([{ weight_kg: 12, reps: 9, per_side: false }]))
    await waitFor(() => expect(recordButton().textContent).toBe('Записать подход 2'))
    openPlan()
    expect(rowTexts(CURL).slice(0, 2)).toEqual(['12×9', '12×10'])  // a correction does not carry over
  })

  it('a later set tapped in the plan is set up in advance; «Готово» goes back to recording', () => {
    setup(workout(me()))
    openPlan()
    fireEvent.click(rowBody(CURL, 2))
    expect(screen.getByText('подход 3 заранее')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Вес +2,5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }))

    expect(recordButton().textContent).toBe('Записать подход 1')
    openPlan()
    expect(rowTexts(CURL)).toEqual(['12×10', '12×10', '14.5×10', '14.5×10', '14.5×10'])
  })

  it('«по сторонам»: every set is a right and a left with one number', async () => {
    const { fetchMock } = setup(workout(me([exercise(CURL, { last: lastOf(25, 2) })])))
    fireEvent.click(screen.getByRole('button', { name: 'по сторонам' }))
    expect(screen.getByRole('button', { name: 'по сторонам' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByLabelText('сейчас правая')).toBeTruthy()

    record()
    expect(screen.getByLabelText('сейчас левая')).toBeTruthy()
    expect(recordButton().textContent).toBe('Записать подход 1')
    record()

    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets').map(b => [b.set_no, b.side, b.per_side]))
      .toEqual([[1, 'R', false], [2, 'L', false]])
    openPlan()
    expect(rows(CURL).map(r => r.querySelector('.sr__no')!.textContent)).toEqual(['1п', '1л', '2п', '2л'])
  })

  it('takes the sides from the last time', () => {
    const last: LastSets = {
      date: '2026-09-25',
      sets: [
        { weight_kg: 20, per_side: false, reps: 12, side: 'R', warmup: false },
        { weight_kg: 20, per_side: false, reps: 12, side: 'L', warmup: false },
      ],
    }
    setup(workout(me([exercise(CURL, { last })])))
    expect(screen.getByRole('button', { name: 'по сторонам' }).getAttribute('aria-pressed')).toBe('true')
    openPlan()
    expect(rows(CURL).map(r => r.querySelector('.sr__no')!.textContent)).toEqual(['1п', '1л'])
  })

  it('the bin on the unfolded exercise asks inside the app and removes it with its sets', async () => {
    const remaining = me([exercise(TRICEPS)])
    const { fetchMock } = setup(workout(me([exercise(CURL), exercise(TRICEPS, { order: 2 })])), {
      [`DELETE /api/live/sessions/41/exercises/${encodeURIComponent(CURL)}`]: remaining,
    })
    record()
    openPlan()
    expect(within(planSheet()).getAllByRole('button', { name: 'Убрать упражнение' })).toHaveLength(1)  // only CURL is unfolded
    await waitFor(() => expect(within(rows(CURL)[0]).getByLabelText('записан')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Убрать упражнение' }))
    let ask = screen.getByRole('dialog', { name: `Убрать «${CURL}» из тренировки?` })
    expect(within(ask).getByText('Записанные подходы (1) тоже удалятся')).toBeTruthy()
    fireEvent.click(within(ask).getByRole('button', { name: 'Отмена' }))
    expect(requests(fetchMock).filter(r => r.startsWith('DELETE'))).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Убрать упражнение' }))
    ask = screen.getByRole('dialog', { name: `Убрать «${CURL}» из тренировки?` })
    fireEvent.click(within(ask).getByRole('button', { name: 'Убрать' }))

    await waitFor(() => expect(chipNames()).toEqual([TRICEPS]))
    expect(requests(fetchMock)).toContain(`DELETE /api/live/sessions/41/exercises/${encodeURIComponent(CURL)}`)
    expect(heading()).toBe(TRICEPS)
  })

  it('removing an exercise without sets asks without the warning', () => {
    setup(workout(me()))
    openPlan()
    fireEvent.click(screen.getByRole('button', { name: 'Убрать упражнение' }))
    const ask = screen.getByRole('dialog', { name: `Убрать «${CURL}» из тренировки?` })
    expect(within(ask).queryByText(/Записанные подходы/)).toBeNull()
  })

  it('two people: a switch at the top shows the other person\'s plan', () => {
    setup(workout(me(), client()))
    openPlan()
    expect(within(planSheet()).getByRole('button', { name: 'Тренер' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(planSheet()).getByRole('button', { name: 'Иван' }))
    expect(screen.getByRole('list', { name: 'План: Иван' })).toBeTruthy()
    expect(board().getAttribute('aria-label')).toBe('Иван: ход')
  })
})

describe('«Пометки»', () => {
  const sheet = () => screen.getByRole('dialog', { name: 'Пометки' })
  const openMarks = () => fireEvent.click(screen.getByRole('button', { name: 'пометки' }))

  it('marks belong to a set: a set not recorded yet takes them with «Записать»', async () => {
    const { fetchMock } = setup(workout(me()))
    openMarks()
    expect(within(sheet()).getByText(`${CURL} · подход 1`)).toBeTruthy()
    expect(within(sheet()).getByRole('button', { name: 'Подход 1' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(sheet()).getByRole('button', { name: 'отказ с первого' }))
    fireEvent.change(within(sheet()).getByLabelText('Заметка к подходу'), { target: { value: 'локти прижать' } })
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Разминка' }))
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Сохранить' }))

    record()
    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))
    const [first, second] = bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')
    expect([first.warmup, first.effort, first.note]).toEqual([true, 'fail_first', 'локти прижать'])
    expect([second.warmup, second.effort, second.note]).toEqual([false, null, null])  // the next set has its own
    expect(requests(fetchMock).some(r => r.startsWith('PATCH /api/live/sessions/'))).toBe(false)  // nothing on the exercise

    openPlan()
    expect(within(rows(CURL)[0]).getByText('отказ с первого')).toBeTruthy()
    expect(within(rows(CURL)[0]).getByText('заметка')).toBeTruthy()
  })

  it('a recorded set: another number in the row, its marks go in a PATCH of that set', async () => {
    const { fetchMock } = setup(workout(me()), { 'PATCH /api/live/sets/900': ({ body }: MockRequest) => ({ id: 900, ...body }) })
    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(1))

    openMarks()
    expect(within(sheet()).getByRole('button', { name: 'Подход 2' }).getAttribute('aria-pressed')).toBe('true')  // on the scoreboard
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Подход 1' }))
    fireEvent.click(within(sheet()).getByRole('button', { name: 'с помощью' }))
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(bodiesOf(fetchMock, 'PATCH /api/live/sets/900')).toEqual([{ warmup: false, effort: 'assisted', note: null }]))
    openMarks()
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Подход 1' }))
    expect(within(sheet()).getByRole('button', { name: 'с помощью' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Подход 2' }))
    expect(within(sheet()).getByRole('button', { name: 'с помощью' }).getAttribute('aria-pressed')).toBe('false')
  })
})

describe('Adding exercises: «Добавить упражнения»', () => {
  it('finds by synonym ignoring case and ё; «Новое упражнение» saves a name and a group, ticked', async () => {
    const { fetchMock } = setup(workout(me()), {
      'POST /api/live/sessions/41/exercises': growing(me()),
      'POST /api/exercises/custom': ({ body }: MockRequest) => ({ name: body.name, group: body.group, synonyms: [], custom: true }),
    })
    await openPicker(fetchMock)

    search('ФРАНЦУЗСКИЙ')
    pick(TRICEPS)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))
    await waitFor(() => expect(heading()).toBe(TRICEPS))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises')).toEqual([{ exercise: TRICEPS }])

    fireEvent.click(within(planSheet()).getByRole('button', { name: 'упражнение' }))
    search('Тяга Ёлкина')
    expect(within(picker()).queryByRole('button', { name: /^Разгибания/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Новое упражнение: «Тяга Ёлкина»' }))
    fireEvent.click(screen.getByRole('button', { name: 'руки' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить и отметить' }))

    expect(await screen.findByLabelText('Поиск упражнения')).toBeTruthy()
    expect(markOf('Тяга Ёлкина')).toBe('1')
    expect(bodiesOf(fetchMock, 'POST /api/exercises/custom')).toEqual([{ name: 'Тяга Ёлкина', group: 'руки' }])
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))
    await waitFor(() => expect(heading()).toBe('Тяга Ёлкина'))
  })

  it('every row says «прошлый раз» of this person; a group filters the list', async () => {
    const { fetchMock } = setup(workout(me()), {
      '/api/live/last-all': [{ exercise: BENCH, date: '2026-09-30', weight_kg: 70, reps: 8 }],
    })
    await openPicker(fetchMock)
    await waitFor(() => expect(within(pickRow(BENCH)).getByText('прошлый раз 70 × 8')).toBeTruthy())
    expect(within(pickRow(ROW)).getByText('ещё не было')).toBeTruthy()
    expect(within(pickRow(CURL)).getByText('уже в тренировке')).toBeTruthy()

    fireEvent.click(within(picker()).getByRole('button', { name: 'руки' }))
    expect(within(picker()).queryByRole('button', { name: new RegExp(`^${BENCH}`) })).toBeNull()
    expect(pickRow(TRICEPS)).toBeTruthy()
  })

  it('a tap ticks with a number, a second tap unticks and the numbers move up', async () => {
    const { fetchMock } = setup(workout(me()))
    await openPicker(fetchMock)

    pick(SQUAT)
    pick(BENCH)
    pick(TRICEPS)
    expect([SQUAT, BENCH, TRICEPS].map(markOf)).toEqual(['1', '2', '3'])

    pick(BENCH)
    expect([SQUAT, BENCH, TRICEPS].map(markOf)).toEqual(['1', null, '2'])
    expect((pickRow(CURL) as HTMLButtonElement).disabled).toBe(true)  // «уже в тренировке»
    expect(requests(fetchMock).filter(r => r.startsWith('POST'))).toEqual([])  // nothing added by a tap
  })

  it('ticks survive a new search', async () => {
    const { fetchMock } = setup(workout(me()))
    await openPicker(fetchMock)

    search('жим')
    pick(BENCH)
    search('тяга')
    expect(within(picker()).queryByRole('button', { name: new RegExp(`^${BENCH}`) })).toBeNull()
    pick(ROW)
    expect(screen.getByRole('button', { name: 'Добавить 2' })).toBeTruthy()

    search('')
    expect([BENCH, ROW].map(markOf)).toEqual(['1', '2'])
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

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Добавить упражнения' })).toBeNull())
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises').map(b => b.exercise)).toEqual([ROW, BENCH, SQUAT])
    expect(chipNames()).toEqual([CURL, ROW, BENCH, SQUAT])
  })

  it('one ticked: the scoreboard moves to it', async () => {
    const { fetchMock } = setup(workout(me()), { 'POST /api/live/sessions/41/exercises': growing(me()) })
    await openPicker(fetchMock)
    pick(BENCH)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))

    await waitFor(() => expect(heading()).toBe(BENCH))
  })

  it('several ticked with an exercise in progress: the scoreboard stays, the new ones wait folded', async () => {
    const { fetchMock } = setup(workout(me()), { 'POST /api/live/sessions/41/exercises': growing(me()) })
    await openPicker(fetchMock)
    pick(BENCH)
    pick(ROW)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 2' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Добавить упражнения' })).toBeNull())
    expect(heading()).toBe(CURL)
    expect([CURL, BENCH, ROW].map(isOpen)).toEqual([true, false, false])
  })

  it('several ticked in an empty workout: the scoreboard moves to the first', async () => {
    const empty = me([])
    const { fetchMock } = setup(workout(empty), { 'POST /api/live/sessions/41/exercises': growing(empty) })
    await waitFor(() => expect(requests(fetchMock)).toContain('GET /api/exercises'))
    expect(screen.getByText('Упражнений пока нет')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Упражнения' }))
    pick(BENCH)
    pick(ROW)
    pick(SQUAT)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 3' }))

    await waitFor(() => expect(heading()).toBe(BENCH))
    openPlan()
    expect([BENCH, ROW, SQUAT].map(isOpen)).toEqual([true, false, false])
  })

  it('an error on the second of three: the first is added, the second and third stay ticked, the window stays', async () => {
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

    expect((await within(picker()).findByRole('alert')).textContent).toBe('Сервер не ответил — попробуй ещё раз')
    expect([BENCH, ROW, SQUAT].map(markOf)).toEqual([null, '1', '2'])
    expect(within(pickRow(BENCH)).getByText('уже в тренировке')).toBeTruthy()  // the first went in
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 2' }))  // another try

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Добавить упражнения' })).toBeNull())
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises').map(b => b.exercise)).toEqual([BENCH, ROW, ROW, SQUAT])
    expect(chipNames()).toEqual([CURL, BENCH, ROW, SQUAT])
  })

  it('✕ closes the window without adding anything', async () => {
    const { fetchMock } = setup(workout(me()))
    await openPicker(fetchMock)
    pick(BENCH)
    fireEvent.click(within(picker()).getByRole('button', { name: 'Закрыть' }))

    expect(screen.queryByRole('dialog', { name: 'Добавить упражнения' })).toBeNull()
    expect(requests(fetchMock).filter(r => r.startsWith('POST'))).toEqual([])
  })
})

describe('Joint workout: «И <имя> тоже» and whose set it is', () => {
  const BORIS: LiveSession = { session_id: 43, user: { id: 7, first_name: 'Борис' }, exercises: [exercise(BENCH)] }
  /** Each person's session after the exercise is added: rows come from their own last time. */
  const addedRoutes = {
    'POST /api/live/sessions/41/exercises': ({ body }: MockRequest) =>
      me([exercise(CURL), exercise(body.exercise, { order: 2, last: lastOf(25, 4, 12) })]),
    'POST /api/live/sessions/42/exercises': ({ body }: MockRequest) =>
      client([exercise(SQUAT, { last: lastOf(60, 3, 8) }), exercise(body.exercise, { order: 2, last: lastOf(30, 3, 10) })]),
  }
  const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement

  async function pickTriceps(fetchMock: ReturnType<typeof mockApi>, also: string[] = []) {
    await openPicker(fetchMock)
    search('трицепс')
    pick(TRICEPS)
    for (const name of also) fireEvent.click(box(name))
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))
  }

  it('the window says whose workout it is; the exercise goes to the current person only by default', async () => {
    const { fetchMock } = setup(workout(me(), client()), addedRoutes)

    await openPicker(fetchMock)
    expect(within(picker()).getByText('Тренер')).toBeTruthy()
    search('трицепс')
    pick(TRICEPS)
    expect(box('И Иван тоже').checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }))

    await waitFor(() => expect(heading()).toBe(TRICEPS))
    expect(shown()).toBe('25 × 12')
    expect(requests(fetchMock)).not.toContain('POST /api/live/sessions/42/exercises')
    closeSheet()
    fireEvent.click(screen.getByRole('button', { name: 'Иван: ждёт' }))
    expect(heading()).toBe(SQUAT)  // Ivan goes on with his own exercise
  })

  it('«И Иван тоже» adds it to Ivan as well, with rows from his own last time', async () => {
    const { fetchMock } = setup(workout(me(), client()), addedRoutes)

    await pickTriceps(fetchMock, ['И Иван тоже'])

    await waitFor(() => expect(heading()).toBe(TRICEPS))
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/exercises')).toEqual([{ exercise: TRICEPS }])
    expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/exercises')).toEqual([{ exercise: TRICEPS }])

    fireEvent.click(within(planSheet()).getByRole('button', { name: 'Иван' }))
    expect(heading()).toBe(SQUAT)  // his squat is not finished: he is not pulled out of it
    fireEvent.click(toggle(TRICEPS))  // added to his list, folded
    expect(rowTexts(TRICEPS)).toEqual(Array(3).fill('30×10'))
  })

  it('a participant whose exercise is done moves to the added one', async () => {
    const doneSquat = exercise(SQUAT, {
      last: lastOf(60, 1, 8),
      sets: [{ id: 5, set_no: 1, weight_kg: 60, per_side: false, reps: 8, side: null, warmup: false, rpe: null, client_uid: 'done' }],
    })
    const { fetchMock } = setup(workout(me(), client([doneSquat])), addedRoutes)

    await pickTriceps(fetchMock, ['И Иван тоже'])

    await waitFor(() => expect(heading()).toBe(TRICEPS))
    fireEvent.click(within(planSheet()).getByRole('button', { name: 'Иван' }))
    expect(heading()).toBe(TRICEPS)
    expect(shown()).toBe('30 × 10')
  })

  it('the boxes are off every time the window opens', async () => {
    const { fetchMock } = setup(workout(me(), client()))
    await openPicker(fetchMock)
    pick(TRICEPS)
    fireEvent.click(box('И Иван тоже'))
    expect(box('И Иван тоже').checked).toBe(true)

    fireEvent.click(within(picker()).getByRole('button', { name: 'Закрыть' }))
    fireEvent.click(within(planSheet()).getByRole('button', { name: 'упражнение' }))
    pick(TRICEPS)

    expect(box('И Иван тоже').checked).toBe(false)
  })

  it('one box per other participant; none when one person trains', async () => {
    const { fetchMock } = setup(workout(me(), client(), BORIS))
    await openPicker(fetchMock)
    pick(TRICEPS)
    expect(screen.getAllByRole('checkbox').map(b => b.closest('label')!.textContent)).toEqual(['И Иван тоже', 'И Борис тоже'])

    fireEvent.click(within(picker()).getByRole('button', { name: 'Закрыть' }))
    fireEvent.click(within(planSheet()).getByRole('button', { name: 'Иван' }))
    fireEvent.click(within(planSheet()).getByRole('button', { name: 'упражнение' }))
    pick(TRICEPS)
    expect(screen.getAllByRole('checkbox').map(b => b.closest('label')!.textContent)).toEqual(['И я тоже', 'И Борис тоже'])

    cleanup()
    const alone = setup(workout(me()))
    await openPicker(alone.fetchMock)
    pick(TRICEPS)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('colours: you amber, the other one blue; one person — no names on the scoreboard', () => {
    setup(workout(me(), client()))
    const root = () => document.querySelector('.lw') as HTMLElement
    expect(root().style.getPropertyValue('--pc')).toBe('#FFB23F')
    expect(board().style.borderColor).toBe('rgb(255, 178, 63)')
    expect(screen.getByRole('button', { name: 'Иван: ждёт' }).style.borderColor).toBe('transparent')

    record()  // alternation moves to Ivan
    expect(root().style.getPropertyValue('--pc')).toBe('#4FD1FF')
    expect(board().style.borderColor).toBe('rgb(79, 209, 255)')

    cleanup()
    setup(workout(me()))
    expect(root().classList.contains('lw--two')).toBe(false)
    expect(board().querySelector('.t-l')).toBeNull()
  })

  it('the trainer logging only a client: the client is blue, with the name', () => {
    setup(workout(client()))
    expect(board().style.borderColor).toBe('rgb(79, 209, 255)')
    expect(within(board()).getByText('Иван')).toBeTruthy()
  })
})

describe('Finishing and deleting', () => {
  it('«Завершить» shows sets and exercises per person, then finishes the workout', async () => {
    const { fetchMock, onFinished } = setup(workout(me(), client()), { 'POST /api/live/finish': { finished: [41], deleted: [42] } })
    fireEvent.click(screen.getByRole('button', { name: 'по очереди' }))  // stay with me
    record()
    record()
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/41/sets')).toHaveLength(2))

    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    const summary = screen.getByRole('dialog', { name: 'Завершить тренировку?' })
    expect(within(summary).getByText('12 × 10 ×2')).toBeTruthy()
    expect(within(summary).getAllByText('Иван').length).toBeGreaterThan(0)
    expect(within(summary).getByText('не начато')).toBeTruthy()
    expect(within(summary).getByText('Нет ни одного подхода — эта тренировка не сохранится')).toBeTruthy()
    expect(within(summary).getByText('2', { selector: '.sr-only' })).toBeTruthy()  // 2 sets of mine

    fireEvent.click(within(summary).getByRole('button', { name: 'Завершить и сохранить' }))
    await waitFor(() => expect(onFinished).toHaveBeenCalled())
    expect(requests(fetchMock)).toContain('POST /api/live/finish')
  })

  it('«Вернуться к тренировке» closes the sheet', () => {
    setup(workout(me()))
    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к тренировке' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('«Удалить тренировку целиком» asks inside the app, deletes and goes back to the start', async () => {
    const { fetchMock, onDeleted, onFinished } = setup(workout(me(), client()), { 'DELETE /api/live': null })
    record()  // me
    record()  // Ivan
    await waitFor(() => expect(bodiesOf(fetchMock, 'POST /api/live/sessions/42/sets')).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку целиком' }))
    let ask = screen.getByRole('dialog', { name: 'Удалить тренировку целиком?' })
    expect(within(ask).getByText('Записанные подходы (2) удалятся у всех участников')).toBeTruthy()

    fireEvent.click(within(ask).getByRole('button', { name: 'Отмена' }))
    expect(requests(fetchMock)).not.toContain('DELETE /api/live')

    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку целиком' }))
    ask = screen.getByRole('dialog', { name: 'Удалить тренировку целиком?' })
    fireEvent.click(within(ask).getByRole('button', { name: 'Удалить' }))

    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(requests(fetchMock)).toContain('DELETE /api/live')
    expect(onFinished).not.toHaveBeenCalled()
  })

  it('without recorded sets the question has no warning line', () => {
    setup(workout(me()))
    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Удалить тренировку целиком' }))
    expect(within(screen.getByRole('dialog', { name: 'Удалить тренировку целиком?' })).queryByText(/Записанные подходы/)).toBeNull()
  })
})

describe('Moving exercises by the handle in «План»', () => {
  afterEach(() => vi.restoreAllMocks())
  const three = () => me([exercise(CURL, { order: 1 }), exercise(SQUAT, { order: 2 }), exercise(BENCH, { order: 3 })])

  /** jsdom lays nothing out: every exercise of the plan is 60 px tall with 8 px between them, from y = 100. */
  function layOut() {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const i = this.classList.contains('pl-ex') ? [...this.parentElement!.children].indexOf(this) : -1
      const top = i >= 0 ? 100 + i * 68 : 0
      const height = i >= 0 ? 60 : 0
      return { top, bottom: top + height, height, left: 0, right: 360, width: 360, x: 0, y: top, toJSON: () => ({}) } as DOMRect
    })
  }

  const names = () => [...planSheet().querySelectorAll('.pl-ex__name')].map(n => n.textContent)
  const item = (name: string) => toggle(name).closest('li') as HTMLElement
  const handle = (name: string) => within(item(name)).getByRole('button', { name: 'Переместить упражнение' })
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

  it('every exercise of the plan has a handle on the right, folded or not', () => {
    setup(workout(three()))
    openPlan()
    for (const name of [CURL, SQUAT, BENCH]) {
      const buttons = within(item(name).querySelector('.pl-ex__head') as HTMLElement).getAllByRole('button')
      expect(buttons[buttons.length - 1].getAttribute('aria-label')).toBe('Переместить упражнение')
      expect(handle(name).querySelector('svg')).toBeTruthy()
    }
  })

  it('dragging moves the exercise; one PUT with the whole order when let go; nothing else is reset', async () => {
    const { fetchMock } = setup(workout(three()), { 'PUT /api/live/sessions/41/exercises': reordered(three()) })
    record()
    fireEvent.click(screen.getByRole('button', { name: 'Вес +2,5' }))  // typed, not recorded
    openPlan()
    layOut()

    dragBy(CURL, 150)  // past the middles of the two below
    expect(item(CURL).classList.contains('is-dragging')).toBe(true)
    expect(item(CURL).style.transform).toBe('translateY(150px)')
    expect(item(SQUAT).style.transform).toBe('translateY(-68px)')  // the others step aside
    expect(requests(fetchMock)).not.toContain('PUT /api/live/sessions/41/exercises')  // not while dragging
    drop(CURL)

    expect(names()).toEqual([SQUAT, BENCH, CURL])  // on the screen at once
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/41/exercises')).toEqual([[SQUAT, BENCH, CURL]]))
    closeSheet()
    expect(chipNames()).toEqual([SQUAT, BENCH, CURL])
    expect(heading()).toBe(CURL)  // still the exercise on the scoreboard
    expect(shown()).toBe('14.5 × 10')  // what was typed stays
    expect(recordButton().textContent).toBe('Записать подход 2')
  })

  it('an error puts the order back and says so', async () => {
    setup(workout(three()), { 'PUT /api/live/sessions/41/exercises': () => new Response('db locked', { status: 500 }) })
    openPlan()
    layOut()

    dragBy(BENCH, -140)
    drop(BENCH)
    expect(names()).toEqual([BENCH, CURL, SQUAT])

    await waitFor(() => expect(screen.getByText(/^Порядок не сохранился, вернул как было/)).toBeTruthy())
    expect(names()).toEqual([CURL, SQUAT, BENCH])
  })

  it('a drag that ends where it started, or is cancelled, sends nothing', () => {
    const { fetchMock } = setup(workout(three()))
    openPlan()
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
    openPlan()

    handle(SQUAT).focus()
    fireEvent.keyDown(handle(SQUAT), { key: 'ArrowUp' })
    expect(names()).toEqual([SQUAT, CURL, BENCH])
    expect(document.activeElement).toBe(handle(SQUAT))
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/41/exercises')).toHaveLength(1))

    fireEvent.keyDown(handle(CURL), { key: 'ArrowDown' })
    expect(names()).toEqual([SQUAT, BENCH, CURL])
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/41/exercises')).toEqual([
      [SQUAT, CURL, BENCH], [SQUAT, BENCH, CURL],
    ]))
  })

  it('a tap on the handle neither folds nor unfolds', () => {
    setup(workout(three()))
    openPlan()
    fireEvent.click(handle(SQUAT))
    expect(isOpen(SQUAT)).toBe(false)
    fireEvent.click(handle(CURL))
    expect(isOpen(CURL)).toBe(true)
  })

  it('in a joint workout only the plan on view is reordered', async () => {
    const ivan = client([exercise(SQUAT, { order: 1 }), exercise(BENCH, { order: 2 })])
    const { fetchMock } = setup(workout(three(), ivan), { 'PUT /api/live/sessions/42/exercises': reordered(ivan) })
    openPlan()
    fireEvent.click(within(planSheet()).getByRole('button', { name: 'Иван' }))
    layOut()

    dragBy(BENCH, -80)
    drop(BENCH)

    expect(names()).toEqual([BENCH, SQUAT])
    await waitFor(() => expect(bodiesOf(fetchMock, 'PUT /api/live/sessions/42/exercises')).toEqual([[BENCH, SQUAT]]))
    expect(requests(fetchMock).filter(r => r.startsWith('PUT'))).toEqual(['PUT /api/live/sessions/42/exercises'])
    fireEvent.click(within(planSheet()).getByRole('button', { name: 'Тренер' }))
    expect(names()).toEqual([CURL, SQUAT, BENCH])
  })
})
