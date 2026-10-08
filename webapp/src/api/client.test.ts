import { describe, expect, it } from 'vitest'
import { mockApi } from '../test/mockApi'
import { api, ApiError, errorText } from './client'

describe('the last answer of a GET', () => {
  it('is kept by path and query, nothing before the first answer', async () => {
    mockApi({ '/api/goal': { goal: 3 } })
    expect(api.peek('/api/goal')).toBeUndefined()
    await api.get('/api/goal')
    expect(api.peek('/api/goal')).toEqual({ goal: 3 })
    expect(api.peek('/api/goal?x=1')).toBeUndefined()
  })

  it('a failed request keeps the previous answer', async () => {
    mockApi({ '/api/goal': { goal: 3 } })
    await api.get('/api/goal')
    mockApi({})
    await expect(api.get('/api/goal')).rejects.toThrow()
    expect(api.peek('/api/goal')).toEqual({ goal: 3 })
  })

  it('remember replaces it with what the screen changed', () => {
    api.remember('/api/goal', { goal: 5 })
    expect(api.peek('/api/goal')).toEqual({ goal: 5 })
  })
})

describe('errorText: what a person reads about a failed request', () => {
  it('never the raw «409: {"detail": …}»', () => {
    expect(errorText(new ApiError(409, '{"detail":"This slot is already taken"}'))).toBe('Не получилось: данные уже изменились — открой экран заново')
    expect(errorText(new ApiError(500, 'Internal Server Error'))).toBe('Сервер не ответил — попробуй ещё раз')
    expect(errorText(new ApiError(422, '{"detail":[{"loc":["body"]}]}'))).toBe('Сервер не принял данные — проверь, что введено')
  })

  it('the server\'s own words when they are Russian', () => {
    expect(errorText(new ApiError(400, '{"detail":"Нельзя записаться в прошлое"}'))).toBe('Нельзя записаться в прошлое')
  })

  it('no connection and a timeout read the same', () => {
    expect(errorText(new TypeError('Load failed'))).toBe('Нет связи с сервером')
    expect(errorText(new DOMException('aborted', 'AbortError'))).toBe('Нет связи с сервером')
  })

  it('a message the app wrote itself stays as it is', () => {
    expect(errorText(new Error('нет связи, не отправлено: 2'))).toBe('нет связи, не отправлено: 2')
  })
})
