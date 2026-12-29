import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { inject } from 'vitest'
import { OWNER_EMAIL, OWNER_PASSWORD, appEnv, psql, resetData } from './db.mjs'

export { OWNER_EMAIL, OWNER_PASSWORD }

export interface Reply {
  status: number
  body: any
  headers: Headers
  cookie: string | null
}

/**
 * Boots the real Express app in this process against the test database.
 * VERCEL=1 makes server/index.js export the app without listening.
 * Each test file is isolated, so each gets its own app and login rate limiter.
 */
export async function startApp(extraEnv: Record<string, string> = {}) {
  const db = inject('db')
  Object.assign(process.env, appEnv(db.port, { VERCEL: '1', ...extraEnv }))
  const { default: app } = await import('../../server/index.js')
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening))
  })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  let session = ''

  async function call(method: string, path: string, body?: unknown, options: { cookie?: string | null; headers?: Record<string, string>; raw?: string } = {}): Promise<Reply> {
    const cookie = options.cookie === undefined ? session : options.cookie
    const payload = options.raw ?? (body === undefined ? undefined : JSON.stringify(body))
    const response = await fetch(url + path, {
      method,
      body: payload,
      headers: {
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie ? { cookie } : {}),
        ...options.headers,
      },
    })
    const text = await response.text()
    let parsed: unknown = text
    try { parsed = JSON.parse(text) } catch { /* not JSON */ }
    return {
      status: response.status,
      body: parsed,
      headers: response.headers,
      cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null,
    }
  }

  return {
    url,
    db,
    call,
    async login() {
      const reply = await call('POST', '/api/session/login', { email: OWNER_EMAIL, password: OWNER_PASSWORD }, { cookie: null })
      if (reply.status !== 200) throw new Error(`Test login failed: ${reply.status}`)
      session = reply.cookie!
      return session
    },
    reset: () => resetData(db.name),
    sql: (query: string) => psql(db.name, query).trim(),
    stop: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()) }),
  }
}

export type TestApp = Awaited<ReturnType<typeof startApp>>

export const row = (overrides: Record<string, unknown> = {}) => ({
  occurred_on: '2026-12-15', item: 'Tea', amount: 25, currency: 'INR', kind: 'expense',
  category: 'Food', payment_mode: 'upi', ...overrides,
})
