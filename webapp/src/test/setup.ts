import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { api } from '../api/client'
import { outbox } from '../lib/outbox'

// jsdom has no PointerEvent: without it fireEvent.pointerDown() etc. lose clientY and pointerId.
if (typeof globalThis.PointerEvent === 'undefined') {
  class PointerEventStub extends MouseEvent {
    pointerId: number
    pointerType: string

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 1
      this.pointerType = init.pointerType ?? 'touch'
    }
  }
  globalThis.PointerEvent = PointerEventStub as unknown as typeof PointerEvent
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  api.forget()
  outbox.reset()
})
