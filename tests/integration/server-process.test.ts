// Starts server/index.js as a real process, the way `npm start` and Docker do.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { appEnv, root } from '../helpers/db.mjs'

const entry = path.join(root, 'server', 'index.js')
const freePort = () => new Promise<number>((resolve) => {
  const probe = createServer().listen(0, () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)) })
})

describe('startup configuration', () => {
  it.each<[string, Record<string, string>]>([
    ['no owner email', { OWNER_EMAIL: '' }],
    ['no password hash', { OWNER_PASSWORD_HASH: '' }],
    ['a plain-text password', { OWNER_PASSWORD_HASH: 'hunter2hunter2' }],
  ])('refuses to start with %s', (_name, override) => {
    const result = spawnSync(process.execPath, [entry], { env: { ...process.env, ...appEnv(1, override), VERCEL: '' }, encoding: 'utf8', timeout: 15_000 })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('Set OWNER_EMAIL')
  })
})

describe('running server', () => {
  let child: ChildProcess
  let url = ''

  beforeAll(async () => {
    const port = await freePort()
    url = `http://127.0.0.1:${port}`
    child = spawn(process.execPath, [entry], { env: { ...process.env, ...appEnv(inject('db').port, { COOKIE_SECURE: 'true' }), VERCEL: '', PORT: String(port) }, stdio: 'ignore' })
    for (let i = 0; i < 100; i += 1) {
      try { if ((await fetch(`${url}/api/health`)).ok) return } catch { /* starting */ }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('server did not start')
  })
  afterAll(() => { child.kill() })

  it('marks cookies Secure when COOKIE_SECURE=true', async () => {
    const response = await fetch(`${url}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@test.local', password: 'correct-horse-battery-staple' }) })
    expect(response.headers.get('set-cookie')).toMatch(/; Secure/)
  })

  it.skipIf(!existsSync(path.join(root, 'dist', 'index.html')))('serves the built app and falls back to index.html', async () => {
    for (const route of ['/', '/transactions', '/deep/link']) {
      const response = await fetch(url + route)
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('<div id="root">')
    }
    expect((await fetch(`${url}/manifest.webmanifest`)).status).toBe(200)
  })

  it('cannot be tricked past the login limit with a forged X-Forwarded-For', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 11; i += 1) {
      const response = await fetch(`${url}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${i}` }, body: '{}' })
      statuses.push(response.status)
    }
    expect(statuses.at(-1)).toBe(429)
  })

  it('does not serve secrets or source files', async () => {
    for (const route of ['/.env', '/server/index.js', '/..%2f.env', '/%2e%2e/package.json']) {
      const body = await (await fetch(url + route)).text()
      expect(body, route).not.toMatch(/OWNER_PASSWORD_HASH|"devDependencies"/)
    }
  })
})
