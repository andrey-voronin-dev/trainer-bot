import { vi } from 'vitest'

/** Replaces fetch: responds with routes[path] (query string ignored), 404 otherwise.
 *  Returns the mock so tests can check which URLs were requested. */
export function mockApi(routes: Record<string, unknown>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const path = String(input).split('?')[0]
    if (!(path in routes)) return new Response(`not mocked: ${path}`, { status: 404 })
    return new Response(JSON.stringify(routes[path]), {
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

/** The answer the user gives in the confirmation dialog (browser fallback). */
export function answerConfirm(answer: boolean) {
  const confirm = vi.fn((_message?: string) => answer)
  vi.stubGlobal('confirm', confirm)
  return confirm
}
