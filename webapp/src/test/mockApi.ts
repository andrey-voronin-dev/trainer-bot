import { vi } from 'vitest'

export interface MockRequest {
  method: string
  url: string
  body: any
}

/** A route answers with a value (sent as JSON), or with a function of the request that
 *  returns the value or a Response — a function that throws acts as a network error. */
export type Route = unknown | ((req: MockRequest) => unknown)

/** Replaces fetch. Routes are keyed by path ("/api/live") or by method and path
 *  ("POST /api/live"); the query string is ignored; anything else gets 404.
 *  Returns the mock so tests can check which URLs were requested. */
export function mockApi(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = String(input).split('?')[0]
    const key = `${method} ${path}` in routes ? `${method} ${path}` : path
    if (!(key in routes)) return new Response(`not mocked: ${method} ${path}`, { status: 404 })
    let value = routes[key]
    if (typeof value === 'function') {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      value = await (value as (req: MockRequest) => unknown)({ method, url: String(input), body })
      if (value instanceof Response) return value
    }
    return new Response(JSON.stringify(value ?? null), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

export function requestedUrls(fetchMock: ReturnType<typeof mockApi>): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input))
}

/** "METHOD url" of every request, e.g. "DELETE /api/bodyweight/5". */
export function requests(fetchMock: ReturnType<typeof mockApi>): string[] {
  return fetchMock.mock.calls.map(([input, init]) => `${init?.method ?? 'GET'} ${String(input)}`)
}

/** JSON bodies of the requests made as "METHOD url". */
export function bodiesOf(fetchMock: ReturnType<typeof mockApi>, request: string): any[] {
  return fetchMock.mock.calls
    .filter(([input, init]) => `${init?.method ?? 'GET'} ${String(input)}` === request)
    .map(([, init]) => JSON.parse(String(init?.body)))
}

/** The answer the user gives in the confirmation dialog (browser fallback). */
export function answerConfirm(answer: boolean) {
  const confirm = vi.fn((_message?: string) => answer)
  vi.stubGlobal('confirm', confirm)
  return confirm
}
