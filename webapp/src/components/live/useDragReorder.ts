import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { tg } from '../../lib/telegram'

/** The part of the screen where the list is visible (between a sticky header and a fixed
 *  bottom panel, for example), in viewport pixels; autoscroll starts near its edges. */
export type VisibleArea = () => { top: number; bottom: number }

interface Options {
  keys: string[]
  /** The whole new order; called once, when the item is let go (or moved by a key). */
  onMove: (next: string[]) => void
  visibleArea?: VisibleArea
  /** How the item is called in the announcement after a move by keys. */
  describe?: (key: string) => string
}

interface Drag {
  key: string
  from: number
  to: number
  dy: number     // how far the item has gone from its place, scrolling included
  shift: number  // how far the others step aside: the item's height and the gap
}

interface Gesture {
  key: string
  keys: string[]
  from: number
  to: number
  pointerId: number
  startY: number
  lastY: number
  startScroll: number
  centers: number[]  // of every item when the drag started, in viewport pixels
  shift: number
  scroller: HTMLElement
  frame: number
  measured: boolean
}

const EDGE = 72       // px from the edge of the visible area where autoscroll starts
const MAX_SPEED = 16  // px per frame at the very edge

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

function scrollParent(el: HTMLElement | null): HTMLElement {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

const nextFrame = (cb: () => void) =>
  window.requestAnimationFrame ? window.requestAnimationFrame(cb) : window.setTimeout(cb, 16)
const cancelFrame = (id: number) =>
  window.cancelAnimationFrame ? window.cancelAnimationFrame(id) : window.clearTimeout(id)

/** Reordering a list by dragging a handle (a real <button>), mouse, finger or pen alike, or by
 *  ↑/↓ on the focused handle. The item follows the finger and the others step aside; the new
 *  order goes to onMove only when the item is let go. Near the top or bottom of the visible
 *  area the list scrolls by itself. The handle has touch-action: none, so the page does not
 *  scroll under the finger meanwhile. */
export function useDragReorder({ keys, onMove, visibleArea, describe }: Options) {
  const items = useRef(new Map<string, HTMLElement>())
  const handles = useRef(new Map<string, HTMLButtonElement>())
  const gesture = useRef<Gesture | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const refocus = useRef<string | null>(null)

  // Measured after the render that marked the item as dragged: the list may show it smaller
  // meanwhile (an unfolded exercise shows only its header), so the others are measured as
  // they stand while it moves.
  useLayoutEffect(() => {
    const g = gesture.current
    if (!g || g.measured) return
    const rects = g.keys.map(k => items.current.get(k)?.getBoundingClientRect())
    if (rects.some(r => !r)) { end(false); return }
    const boxes = rects as DOMRect[]
    g.centers = boxes.map(r => r.top + r.height / 2)
    g.shift = boxes[g.from].height + Math.max(0, boxes[1].top - boxes[0].bottom)
    g.startScroll = g.scroller.scrollTop
    g.measured = true
    update()
  })

  // A moved node can lose focus when React puts it in its new place; keys keep working.
  useLayoutEffect(() => {
    if (refocus.current === null) return
    const handle = handles.current.get(refocus.current)
    refocus.current = null
    if (handle && document.activeElement !== handle) handle.focus()
  })

  function update() {
    const g = gesture.current
    if (!g || !g.measured) return
    const dy = g.lastY - g.startY + (g.scroller.scrollTop - g.startScroll)
    const center = g.centers[g.from] + dy
    const to = g.centers.filter((c, i) => i !== g.from && c < center).length
    g.to = to
    setDrag({ key: g.key, from: g.from, to, dy, shift: g.shift })
  }

  function area(g: Gesture) {
    const box = visibleArea?.()
    if (box && box.bottom > box.top) return box
    if (g.scroller === document.scrollingElement || g.scroller === document.documentElement) {
      return { top: 0, bottom: window.innerHeight }
    }
    const rect = g.scroller.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom }
  }

  function autoscroll() {
    const g = gesture.current
    if (!g) return
    if (!g.measured) { g.frame = nextFrame(autoscroll); return }
    const { top, bottom } = area(g)
    let speed = 0
    if (g.lastY < top + EDGE) speed = -Math.ceil(Math.min(1, (top + EDGE - g.lastY) / EDGE) * MAX_SPEED)
    else if (g.lastY > bottom - EDGE) speed = Math.ceil(Math.min(1, (g.lastY - (bottom - EDGE)) / EDGE) * MAX_SPEED)
    if (speed !== 0) {
      const before = g.scroller.scrollTop
      g.scroller.scrollTop = before + speed
      if (g.scroller.scrollTop !== before) update()
    }
    g.frame = nextFrame(autoscroll)
  }

  function start(key: string, e: PointerEvent<HTMLButtonElement>) {
    if (gesture.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    const from = keys.indexOf(key)
    if (from < 0 || keys.length < 2 || !items.current.has(key)) return
    const scroller = scrollParent(items.current.get(key) ?? null)
    try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* the pointer is gone already */ }
    gesture.current = {
      key, keys: [...keys], from, to: from, pointerId: e.pointerId, startY: e.clientY, lastY: e.clientY,
      startScroll: scroller.scrollTop, centers: [], shift: 0, scroller, frame: 0, measured: false,
    }
    tg?.HapticFeedback?.impactOccurred('light')
    setDrag({ key, from, to: from, dy: 0, shift: 0 })  // the measuring follows this render
    gesture.current.frame = nextFrame(autoscroll)
  }

  function end(commit: boolean) {
    const g = gesture.current
    if (!g) return
    cancelFrame(g.frame)
    gesture.current = null
    setDrag(null)
    if (commit && g.to !== g.from) {
      tg?.HapticFeedback?.selectionChanged()
      onMove(moveItem(g.keys, g.from, g.to))
    }
  }

  function keyMove(key: string, e: KeyboardEvent<HTMLButtonElement>) {
    const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (by === 0 || gesture.current) return
    e.preventDefault()
    const from = keys.indexOf(key)
    const to = from + by
    if (from < 0 || to < 0 || to >= keys.length) return
    refocus.current = key
    onMove(moveItem(keys, from, to))
    setAnnouncement(`${describe ? describe(key) : key}: ${to + 1} из ${keys.length}`)
  }

  function itemProps(key: string): { ref: (el: HTMLElement | null) => void; style?: CSSProperties; 'data-dragging'?: true } {
    const ref = (el: HTMLElement | null) => {
      if (el) items.current.set(key, el)
      else items.current.delete(key)
    }
    if (!drag) return { ref }
    const i = keys.indexOf(key)
    if (key === drag.key) {
      return { ref, 'data-dragging': true, style: { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 4 } }
    }
    let offset = 0
    if (drag.from < drag.to && i > drag.from && i <= drag.to) offset = -drag.shift
    if (drag.to < drag.from && i >= drag.to && i < drag.from) offset = drag.shift
    return { ref, style: { transform: offset ? `translateY(${offset}px)` : undefined, transition: 'transform 150ms ease' } }
  }

  function handleProps(key: string) {
    return {
      ref: (el: HTMLButtonElement | null) => {
        if (el) handles.current.set(key, el)
        else handles.current.delete(key)
      },
      type: 'button' as const,
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => start(key, e),
      onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
        const g = gesture.current
        if (!g || g.pointerId !== e.pointerId) return
        g.lastY = e.clientY
        update()
      },
      onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
        if (gesture.current?.pointerId === e.pointerId) end(true)
      },
      onPointerCancel: () => end(false),
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => keyMove(key, e),
    }
  }

  return { itemProps, handleProps, dragging: drag?.key ?? null, announcement }
}
