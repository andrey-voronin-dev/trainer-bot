import { getInitData } from '../lib/telegram'

const DEV_USER_ID = 1051956469

function getAuthHeader(): string {
  const initData = getInitData()
  if (initData) return `tma ${initData}`
  return `dev ${DEV_USER_ID}`
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: getAuthHeader(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(`${res.status}: ${text}`)
  }
  return res.json() as Promise<T>
}

async function requestNoBody(method: string, path: string): Promise<void> {
  const res = await fetch(path, {
    method,
    headers: { Authorization: getAuthHeader() },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(`${res.status}: ${text}`)
  }
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: (path: string) => requestNoBody('DELETE', path),
}
