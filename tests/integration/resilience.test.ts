import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { docker, psql, removeContainer, root, startDatabase } from '../helpers/db.mjs'
import { startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { app = await startApp(); await app.login() })
afterAll(() => app.stop())

it('survives the database dropping its connections and then recovers', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect((await app.call('GET', '/api/transactions')).status).toBe(200)
  app.sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'paisa_app'")
  await new Promise((resolve) => setTimeout(resolve, 500))
  // An unhandled 'error' event here would fail the run as an uncaught exception.
  expect(log).toHaveBeenCalled()
  expect((await app.call('GET', '/api/transactions')).status).toBe(200)
})

describe('hosted database setup', () => {
  const name = `paisa-test-hosted-${process.pid}`
  afterAll(() => removeContainer(name))

  it('init.sql works on a database not named "paisa" (Neon, Vercel Postgres)', async () => {
    await startDatabase(name, { init: false, database: 'neondb' })
    docker(['cp', path.join(root, 'db', 'init.sql'), `${name}:/tmp/init.sql`])
    psql(name, '', { database: 'neondb', args: ['-f', '/tmp/init.sql'] })
    expect(psql(name, "SELECT has_database_privilege('paisa_app', 'neondb', 'CONNECT');", { database: 'neondb' }).trim()).toBe('t')
  }, 90_000)
})
