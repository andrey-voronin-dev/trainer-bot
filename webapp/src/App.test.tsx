import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App'
import { mockApi } from './test/mockApi'

describe('App routes', () => {
  it('sends the removed /workout/new page to the home screen', async () => {
    mockApi({})  // every API call answers 404; the home screen still renders
    window.history.pushState({}, '', '/workout/new')

    render(<App />)

    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(await screen.findByRole('button', { name: 'тренировка' })).toBeTruthy()
  })
})
