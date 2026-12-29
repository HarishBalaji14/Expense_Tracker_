import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OWNER_EMAIL, OWNER_PASSWORD, startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { app = await startApp() })
afterAll(() => app.stop())

const protectedRoutes: Array<[string, string]> = [
  ['GET', '/api/transactions'], ['POST', '/api/transactions'], ['PUT', '/api/transactions/x'], ['DELETE', '/api/transactions/x'],
  ['POST', '/api/import'], ['GET', '/api/corrections'], ['POST', '/api/corrections'], ['GET', '/api/rules'], ['POST', '/api/rules'],
  ['GET', '/api/categories'], ['POST', '/api/categories'], ['POST', '/api/categories/rename'], ['POST', '/api/categories/delete'], ['GET', '/api/budgets'],
  ['PUT', '/api/budgets'], ['GET', '/api/cards'], ['POST', '/api/cards'], ['PUT', '/api/cards'], ['DELETE', '/api/cards'], ['POST', '/api/card-assignments'], ['GET', '/api/settings'], ['PUT', '/api/settings'], ['POST', '/api/summary'], ['POST', '/api/parse'],
]

describe('access control', () => {
  it.each(protectedRoutes)('%s %s needs a session', async (method, path) => {
    expect((await app.call(method, path, undefined, { cookie: null })).status).toBe(401)
  })

  it.each(protectedRoutes)('%s %s rejects a forged session', async (method, path) => {
    expect((await app.call(method, path, undefined, { cookie: 'paisa_session=forged' })).status).toBe(401)
  })

  it('health is public', async () => {
    expect(await app.call('GET', '/api/health')).toMatchObject({ status: 200, body: { ok: true } })
  })

  it('sends security headers', async () => {
    const { headers } = await app.call('GET', '/api/health')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('x-frame-options')).toBe('DENY')
    expect(headers.get('referrer-policy')).toBe('no-referrer')
    expect(headers.get('cache-control')).toBe('no-store')
    expect(headers.get('x-powered-by')).toBeNull()
    expect(headers.get('content-security-policy')).toContain("script-src 'self';")
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(headers.get('strict-transport-security')).toContain('max-age=')
  })

  it.each(['https://evil.example', 'null', 'garbage'])('blocks cross-origin requests from %s', async (origin) => {
    const login = await app.call('POST', '/api/session/login', { email: OWNER_EMAIL, password: OWNER_PASSWORD }, { headers: { origin }, cookie: null })
    expect(login.status).toBe(403)
    expect(login.cookie).toBeNull()
  })
})

// Login attempts are limited to 10 per file, so the order below is deliberate.
describe('session lifecycle', () => {
  let cookie = ''

  it('rejects a wrong password, a wrong email and missing fields identically', async () => {
    for (const body of [{ email: OWNER_EMAIL, password: 'nope' }, { email: 'x@test.local', password: OWNER_PASSWORD }, {}]) {
      const reply = await app.call('POST', '/api/session/login', body, { cookie: null })
      expect(reply).toMatchObject({ status: 401, body: { error: 'Email or password is incorrect.' }, cookie: null })
    }
  })

  it('rejects oversized credentials', async () => {
    expect((await app.call('POST', '/api/session/login', { email: OWNER_EMAIL, password: 'a'.repeat(2000) })).status).toBe(400)
  })

  it('signs in (email is case-insensitive) with a hardened cookie and stores only a token hash', async () => {
    const reply = await app.call('POST', '/api/session/login', { email: `  ${OWNER_EMAIL.toUpperCase()} `, password: OWNER_PASSWORD }, { cookie: null })
    expect(reply).toMatchObject({ status: 200, body: { id: 'owner', email: OWNER_EMAIL } })
    const header = reply.headers.get('set-cookie')!
    expect(header).toMatch(/HttpOnly/i)
    expect(header).toMatch(/Secure/i) // this app runs with VERCEL=1
    expect(header).toMatch(/SameSite=Strict/i)
    expect(header).toMatch(/Max-Age=2592000/)
    cookie = reply.cookie!
    const token = cookie.split('=')[1]
    expect(app.sql(`SELECT count(*) FROM app_sessions WHERE token_hash = '${token}'`)).toBe('0')
    expect((await app.call('GET', '/api/session/me', undefined, { cookie })).body.user.email).toBe(OWNER_EMAIL)
  })

  it('rotates the token on re-login', async () => {
    const reply = await app.call('POST', '/api/session/login', { email: OWNER_EMAIL, password: OWNER_PASSWORD }, { cookie })
    expect(reply.cookie).not.toBe(cookie)
    expect((await app.call('GET', '/api/transactions', undefined, { cookie })).status).toBe(401)
    cookie = reply.cookie!
  })

  it('rejects a session belonging to a former owner email', async () => {
    app.sql("UPDATE app_sessions SET email = 'old@test.local'")
    expect((await app.call('GET', '/api/transactions', undefined, { cookie })).status).toBe(401)
    app.sql(`UPDATE app_sessions SET email = '${OWNER_EMAIL}'`)
  })

  it('logout revokes the token on the server', async () => {
    const reply = await app.call('POST', '/api/session/logout', undefined, { cookie })
    expect(reply.status).toBe(200)
    expect((await app.call('GET', '/api/transactions', undefined, { cookie })).status).toBe(401)
    expect((await app.call('GET', '/api/session/me', undefined, { cookie })).body).toEqual({ user: null })
  })

  it('rejects expired sessions', async () => {
    const reply = await app.call('POST', '/api/session/login', { email: OWNER_EMAIL, password: OWNER_PASSWORD }, { cookie: null })
    app.sql("UPDATE app_sessions SET expires_at = now() - interval '1 second'")
    expect((await app.call('GET', '/api/transactions', undefined, { cookie: reply.cookie })).status).toBe(401)
  })

  it('rate limits password guessing', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 11; i += 1) statuses.push((await app.call('POST', '/api/session/login', { email: OWNER_EMAIL, password: 'guess' }, { cookie: null })).status)
    expect(statuses.at(-1)).toBe(429)
    // Even the right password is refused while limited.
    expect((await app.call('POST', '/api/session/login', { email: OWNER_EMAIL, password: OWNER_PASSWORD }, { cookie: null })).status).toBe(429)
  })
})
