import { describe, expect, it } from 'vitest'
import { mockApi } from '../test/mockApi'
import { api } from './client'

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
