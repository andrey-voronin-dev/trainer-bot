import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import Digits from './Digits'

const cells = (el: HTMLElement) => [...el.querySelectorAll('.dg')].map(c => c.lastElementChild!.textContent)

describe('Digits: a number on the scoreboard', () => {
  it('pads from the left with unlit cells and says the value once', () => {
    const { container } = render(<Digits value={9} cells={2} label="9 дней назад" />)
    const root = container.firstElementChild as HTMLElement
    expect(cells(root)).toEqual(['', '9'])
    expect([...root.querySelectorAll('.gh')].map(g => g.textContent)).toEqual(['8', '8'])
    expect(root.querySelector('.sr-only')!.textContent).toBe('9 дней назад')
  })

  it('a point stands between cells, not in one', () => {
    const { container } = render(<Digits value="78.2" />)
    const root = container.firstElementChild as HTMLElement
    expect(cells(root)).toEqual(['7', '8', '2'])
    // each cell reads «8» (unlit) then its digit: 8·7 8·8 . 8·2
    expect(root.querySelector('[aria-hidden]')!.textContent).toBe('8788.82')
  })
})
