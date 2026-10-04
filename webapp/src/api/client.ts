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

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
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
    headers: authHeaders(),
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
  /** DELETE whose answer has a body, e.g. the session without the removed exercise. */
  deleteJson: <T>(path: string) => request<T>('DELETE', path),
}
