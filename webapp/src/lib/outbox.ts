/** Changes of the workout made with no connection: kept on the phone and sent to the server
 *  one by one, in order, as soon as it can be reached. Sets are sent with their client_uid,
 *  so sending one twice stores it once.
 *
 *  The queue lives in localStorage as well: closing the app with sets not sent yet loses
 *  nothing — they go out the next time it is opened. An answer with an error from the server
 *  itself (4xx) drops the item and says so; no answer at all, a timeout or 5xx keep it for
 *  the next try (on «online», on coming back to the app, and after a growing pause). */
import { api, ApiError, errorText } from '../api/client'

export interface OutboxItem {
  id: string  // the set's client_uid for a new set, a fresh uid for anything else
  method: 'POST' | 'PATCH'
  path: string
  body: Record<string, unknown>
  createdAt: number
}

export type OutboxResult =
  | { id: string; ok: true; answer: unknown }
  | { id: string; ok: false; error: string }

export interface OutboxState {
  size: number
  /** The last try did not get through: the screen says «нет связи». */
  offline: boolean
}

const STORAGE_KEY = 'trena-outbox-v1'
const TIMEOUT_MS = 15_000
const PAUSES_MS = [2_000, 5_000, 10_000, 30_000]

let items: OutboxItem[] = load()
let inFlight: string | null = null
let flushing: Promise<void> | null = null
let failures = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null
let state: OutboxState = { size: items.length, offline: false }
const resultListeners = new Set<(r: OutboxResult) => void>()
const stateListeners = new Set<() => void>()
const waiting = new Map<string, ((r: OutboxResult) => void)[]>()

function load(): OutboxItem[] {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function save() {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch { /* private mode or full: the queue still works while the app is open */ }
}

function setState(next: Partial<OutboxState>) {
  const merged = { ...state, ...next, size: items.length }
  if (merged.size === state.size && merged.offline === state.offline) return
  state = merged
  stateListeners.forEach(l => l())
}

function finish(result: OutboxResult) {
  resultListeners.forEach(l => l(result))
  waiting.get(result.id)?.forEach(resolve => resolve(result))
  waiting.delete(result.id)
}

function scheduleRetry() {
  if (retryTimer !== null) return
  const pause = PAUSES_MS[Math.min(failures - 1, PAUSES_MS.length - 1)]
  retryTimer = setTimeout(() => { retryTimer = null; void flush() }, pause)
}

async function run(): Promise<void> {
  while (items.length > 0) {
    const item = items[0]
    inFlight = item.id
    try {
      const answer = await api.send<unknown>(item.method, item.path, item.body, TIMEOUT_MS)
      items = items.filter(i => i !== item)
      save()
      failures = 0
      setState({ offline: false })
      finish({ id: item.id, ok: true, answer })
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && e.status !== 408 && e.status !== 429) {
        items = items.filter(i => i !== item)
        save()
        setState({ offline: false })
        finish({ id: item.id, ok: false, error: errorText(e) })
        continue
      }
      failures += 1
      setState({ offline: true })
      scheduleRetry()
      return
    } finally {
      inFlight = null
    }
  }
}

/** Sends what is queued; one run at a time. Asked while a run is ending, it runs once more,
 *  so an item added just then is not left behind. */
let again = false
export function flush(): Promise<void> {
  if (flushing) { again = true; return flushing }
  if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null }
  flushing = (async () => {
    do {
      again = false
      await run()
    } while (again && retryTimer === null)
  })().finally(() => { flushing = null })
  return flushing
}

export const outbox = {
  add(item: Omit<OutboxItem, 'createdAt'>) {
    items = [...items, { ...item, createdAt: Date.now() }]
    save()
    setState({})
    void flush()
  },
  /** Changes the body of an item not sent yet; false when it is on its way (or gone). */
  update(id: string, change: Record<string, unknown>): boolean {
    const item = items.find(i => i.id === id)
    if (!item || inFlight === id) return false
    items = items.map(i => (i === item ? { ...i, body: { ...i.body, ...change } } : i))
    save()
    return true
  },
  /** Takes out the items that match and are not on their way. False when one of them is on
   *  its way already: the server may store it, so the caller deals with it after. */
  remove(match: (item: OutboxItem) => boolean): boolean {
    const onItsWay = items.some(i => match(i) && i.id === inFlight)
    items = items.filter(i => !match(i) || i.id === inFlight)
    save()
    setState({})
    return !onItsWay
  },
  has: (id: string) => items.some(i => i.id === id),
  items: (): readonly OutboxItem[] => items,
  /** The result of this item, once there is one. */
  whenDone(id: string): Promise<OutboxResult> {
    return new Promise(resolve => waiting.set(id, [...(waiting.get(id) ?? []), resolve]))
  },
  onResult(listener: (r: OutboxResult) => void): () => void {
    resultListeners.add(listener)
    return () => { resultListeners.delete(listener) }
  },
  subscribe(listener: () => void): () => void {
    stateListeners.add(listener)
    return () => { stateListeners.delete(listener) }
  },
  state: (): OutboxState => state,
  flush,
  /** Tests only: an empty queue and no listeners or timers. */
  reset() {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
    items = []
    inFlight = null
    flushing = null
    again = false
    failures = 0
    state = { size: 0, offline: false }
    waiting.clear()
    resultListeners.clear()
    stateListeners.clear()
    try { globalThis.localStorage?.removeItem(STORAGE_KEY) } catch { /* ignore */ }
  },
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void flush() })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flush()
  })
}
