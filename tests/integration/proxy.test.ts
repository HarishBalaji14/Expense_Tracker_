import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { OWNER_EMAIL, OWNER_PASSWORD, startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { vi.spyOn(console, 'error').mockImplementation(() => {}); app = await startApp() })
afterAll(() => app.stop())

it('behind a proxy (Vercel), a stranger guessing passwords does not lock the owner out', async () => {
  const from = (ip: string, password: string) => app.call('POST', '/api/session/login', { email: OWNER_EMAIL, password }, { cookie: null, headers: { 'x-forwarded-for': ip } })
  for (let i = 0; i < 11; i += 1) await from('203.0.113.9', 'guess')
  expect((await from('198.51.100.7', OWNER_PASSWORD)).status).toBe(200)
})
