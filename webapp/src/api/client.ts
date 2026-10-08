import { getInitData } from '../lib/telegram'

// Opening the app in a plain browser (no Telegram initData) works only on the Vite dev
// server: set VITE_DEV_USER_ID in webapp/.env.local and run the backend with DEV_MODE=true.
// Production builds never send the dev header.
const DEV_USER_ID = import.meta.env.DEV ? import.meta.env.VITE_DEV_USER_ID : undefined

function authHeaders(): Record<string, string> {
  const initData = getInitData()
  if (initData) return { Authorization: `tma ${initData}` }
  if (DEV_USER_ID) return { Authorization: `dev ${DEV_USER_ID}` }
  return {}
}

/** The server answered with an error (4xx, 5xx). Anything else thrown by a request — a
 *  TypeError of fetch, an abort on timeout — means it did not get through. */
export class ApiError extends Error {
  /** FastAPI's «detail» when it is a line of text, else the whole answer. */
  readonly detail: string

  constructor(readonly status: number, text: string) {
    super(`${status}: ${text}`)
    let detail = text
    try {
      const parsed = JSON.parse(text)
      if (typeof parsed?.detail === 'string') detail = parsed.detail
    } catch { /* not JSON: the text as it is */ }
    this.detail = detail
  }
}

/** What to tell a person about a failed request: never the raw «409: {"detail": …}». The
 *  server's own words only when they are Russian (written for people); otherwise by status. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (/[а-яё]/i.test(e.detail)) return e.detail
    if (e.status === 401 || e.status === 403) return 'Нет доступа — закрой приложение и открой заново'
    if (e.status === 404) return 'Не нашлось — возможно, уже удалено'
    if (e.status === 409) return 'Не получилось: данные уже изменились — открой экран заново'
    if (e.status === 400 || e.status === 422) return 'Сервер не принял данные — проверь, что введено'
    return 'Сервер не ответил — попробуй ещё раз'
  }
  // fetch without a connection throws TypeError («Load failed» on iPhone); a timeout — AbortError
  // (an abort is a DOMException, which is not an Error everywhere)
  if (e instanceof TypeError || (e as { name?: unknown } | null)?.name === 'AbortError') return 'Нет связи с сервером'
  if (e instanceof Error && e.message) return e.message
  return 'Ошибка'
}

async function request<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
  // A poor connection in the gym can keep a request hanging for minutes; with a timeout it
  // fails and is tried again later.
  const abort = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = abort ? setTimeout(() => abort.abort(), timeoutMs) : null
  try {
    const res = await fetch(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: abort?.signal,
    })
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText)
      throw new ApiError(res.status, text)
    }
    return await (res.json() as Promise<T>)
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

async function requestNoBody(method: string, path: string): Promise<void> {
  const res = await fetch(path, {
    method,
    headers: authHeaders(),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new ApiError(res.status, text)
  }
}

// The last answer of each GET. A screen opened again draws it at once and refreshes after,
// instead of an empty block that jumps when the answer comes.
const lastAnswer = new Map<string, unknown>()

export const api = {
  get: async <T>(path: string) => {
    const answer = await request<T>('GET', path)
    lastAnswer.set(path, answer)
    return answer
  },
  /** What the last GET of this path returned, if there was one. */
  peek: <T>(path: string) => lastAnswer.get(path) as T | undefined,
  /** Keep what the screen changed itself, so the next peek is not out of date. */
  remember: (path: string, value: unknown) => { lastAnswer.set(path, value) },
  /** Tests only: start every test with nothing remembered. */
  forget: () => { lastAnswer.clear() },
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: (path: string) => requestNoBody('DELETE', path),
  /** A request that gives up after `timeoutMs` (the outbox of the workout screen). */
  send: <T>(method: string, path: string, body: unknown, timeoutMs: number) => request<T>(method, path, body, timeoutMs),
  /** DELETE whose answer has a body, e.g. the session without the removed exercise. */
  deleteJson: <T>(path: string) => request<T>('DELETE', path),
}
