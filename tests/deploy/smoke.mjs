// Post-deploy check. Safe on production: it never writes ledger data.
//   BASE_URL=https://your-app.vercel.app npm run test:smoke
// Optionally set SMOKE_EMAIL and SMOKE_PASSWORD to also verify signed-in reads.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const base = process.env.BASE_URL?.replace(/\/$/, '')
if (!base) throw new Error('Set BASE_URL to the deployment to test.')
const local = /^http:\/\/(localhost|127\.0\.0\.1)/.test(base)
const get = (path, init) => fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init })
const post = (path, body, headers = {}) => get(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

describe(`smoke: ${base}`, () => {
  it('uses HTTPS', { skip: local }, () => assert.match(base, /^https:/))

  it('API and database are healthy', async () => {
    const response = await get('/api/health')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('x-powered-by'), null)
  })

  it('every routed API path reaches the app and requires sign-in', async () => {
    for (const [method, path] of [['GET', '/api/transactions'], ['DELETE', '/api/transactions/00000000-0000-0000-0000-000000000000'], ['POST', '/api/categories/rename'], ['GET', '/api/settings']]) {
      assert.equal((await get(path, { method })).status, 401, `${method} ${path}`)
    }
    assert.deepEqual(await (await get('/api/session/me')).json(), { user: null })
  })

  it('refuses cross-origin sign-in', async () => {
    assert.equal((await post('/api/session/login', {}, { origin: 'https://evil.example' })).status, 403)
    assert.equal((await post('/api/session/logout', {}, { origin: 'https://evil.example' })).status, 403)
  })

  it('refuses a wrong password without setting a cookie', async () => {
    const response = await post('/api/session/login', { email: 'smoke@invalid.example', password: 'wrong-password' })
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('set-cookie'), null)
  })

  it('serves the app and PWA files', async () => {
    const page = await get('/')
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /<div id="root">/)
    for (const asset of [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1])) {
      assert.equal((await get(asset)).status, 200, asset)
    }
    assert.equal((await get('/manifest.webmanifest')).status, 200)
    assert.equal((await get('/sw.js')).status, 200)
  })

  it('does not expose secrets', async () => {
    for (const path of ['/.env', '/server/index.js', '/.git/config']) {
      assert.doesNotMatch(await (await get(path)).text(), /OWNER_PASSWORD_HASH|DATABASE_URL|repositoryformatversion/, path)
    }
  })

  it('signed-in reads work and the cookie is hardened', { skip: !process.env.SMOKE_PASSWORD }, async () => {
    const login = await post('/api/session/login', { email: process.env.SMOKE_EMAIL, password: process.env.SMOKE_PASSWORD })
    assert.equal(login.status, 200)
    const header = login.headers.get('set-cookie')
    assert.match(header, /HttpOnly/i)
    assert.match(header, /SameSite=Strict/i)
    if (!local) assert.match(header, /; Secure/i, 'set COOKIE_SECURE=true')
    const cookie = header.split(';')[0]
    try {
      for (const path of ['/api/transactions', '/api/categories', '/api/budgets', '/api/rules', '/api/corrections', '/api/settings']) {
        assert.equal((await get(path, { headers: { cookie } })).status, 200, path)
      }
    } finally {
      await get('/api/session/logout', { method: 'POST', headers: { cookie } })
    }
  })
})
