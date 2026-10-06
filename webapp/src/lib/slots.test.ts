import { describe, expect, it } from 'vitest'
import { dative, daySlots } from './slots'

describe('Booking slots of a Moscow day', () => {
  it('UTC working hours give the hours of the Moscow day, those after midnight from the UTC day before', () => {
    expect(daySlots('2026-10-04', 7, 10)).toEqual(['2026-10-04T07:00:00', '2026-10-04T08:00:00', '2026-10-04T09:00:00'])
    // 21–23 UTC of 03.10 are 00–02 of 04.10 in Moscow
    expect(daySlots('2026-10-04', 20, 24)).toEqual([
      '2026-10-03T21:00:00', '2026-10-03T22:00:00', '2026-10-03T23:00:00', '2026-10-04T20:00:00',
    ])
  })
})

describe('«Запись к …»: the dative of a first name', () => {
  it.each([
    ['Сергей', 'Сергею'], ['Дмитрий', 'Дмитрию'], ['Илья', 'Илье'], ['Никита', 'Никите'], ['Мария', 'Марии'],
    ['Игорь', 'Игорю'], ['Макс', 'Максу'], ['Анна', 'Анне'], ['Dev', 'Dev'],
  ])('%s → %s', (name, expected) => {
    expect(dative(name)).toBe(expected)
  })
})
