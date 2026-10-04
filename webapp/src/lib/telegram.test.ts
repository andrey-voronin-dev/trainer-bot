import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerConfirm } from '../test/mockApi'
import { confirmAction } from './telegram'

afterEach(() => { delete window.Telegram })

function telegramWebApp(version: string, answer: boolean) {
  const showConfirm = vi.fn((_message: string, callback: (ok: boolean) => void) => callback(answer))
  window.Telegram = {
    WebApp: {
      isVersionAtLeast: (v: string) => parseFloat(version) >= parseFloat(v),
      showConfirm,
    },
  } as unknown as typeof window.Telegram
  return showConfirm
}

describe('confirmAction', () => {
  it("uses Telegram's native dialog when the client supports it", async () => {
    const showConfirm = telegramWebApp('7.0', true)
    const browserConfirm = answerConfirm(false)

    expect(await confirmAction('Удалить?')).toBe(true)
    expect(showConfirm).toHaveBeenCalledWith('Удалить?', expect.any(Function))
    expect(browserConfirm).not.toHaveBeenCalled()
  })

  it('falls back to the browser dialog in old Telegram clients and outside Telegram', async () => {
    telegramWebApp('6.0', true)
    const browserConfirm = answerConfirm(false)
    expect(await confirmAction('Удалить?')).toBe(false)

    delete window.Telegram
    expect(await confirmAction('Удалить?')).toBe(false)
    expect(browserConfirm).toHaveBeenCalledTimes(2)
  })
})
