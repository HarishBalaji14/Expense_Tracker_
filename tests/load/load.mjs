// Performance check against a throwaway database. ROWS=20000 npm run test:load
import assert from 'node:assert/strict'
import { OWNER_EMAIL, OWNER_PASSWORD, appEnv, psql, removeContainer, startDatabase } from '../helpers/db.mjs'

const name = 'paisa-test-load'
const ROWS = Number(process.env.ROWS || 10_000)
const db = await startDatabase(name)
let server
let failure
try {
  Object.assign(process.env, appEnv(db.port, { VERCEL: '1' }))
  const { default: app } = await import('../../server/index.js')
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  const url = `http://127.0.0.1:${server.address().port}`
  psql(name, `INSERT INTO transactions (occurred_on, item, amount, kind, category_name, payment_mode)
    SELECT current_date - (i % 1095), 'Item ' || i, 1 + i % 500, 'expense', 'Food', 'upi' FROM generate_series(1, ${ROWS}) i;`)
  const login = await fetch(`${url}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }) })
  const cookie = login.headers.get('set-cookie').split(';')[0]

  async function run(label, total, concurrency, request) {
    const times = []
    let next = 0, errors = 0, bytes = 0
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (next++ < total) {
        const start = performance.now()
        const response = await request()
        bytes = (await response.arrayBuffer()).byteLength
        if (!response.ok) errors += 1
        times.push(performance.now() - start)
      }
    }))
    times.sort((a, b) => a - b)
    const p95 = times[Math.floor(times.length * 0.95)]
    console.log(`${label}: ${total} requests x${concurrency}, p50 ${times[times.length >> 1].toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, ${(bytes / 1024).toFixed(0)} KiB, ${errors} errors`)
    return { p95, errors, bytes }
  }

  const headers = { cookie, 'content-type': 'application/json' }
  const health = await run('health', 500, 50, () => fetch(`${url}/api/health`))
  const summary = await run('summary', 200, 20, () => fetch(`${url}/api/summary`, { method: 'POST', headers, body: '{"startDate":"2020-01-01","endDate":"2030-01-01"}' }))
  const list = await run(`list ${ROWS} rows`, 40, 5, () => fetch(`${url}/api/transactions`, { headers }))
  assert.equal(health.errors + summary.errors + list.errors, 0, 'no failed requests')
  assert.ok(summary.p95 < 1000, 'summary p95 under 1s')
  assert.ok(list.p95 < 3000, 'list p95 under 3s')
  // Vercel rejects function responses over 4.5 MB, and the list is not paginated.
  assert.ok(list.bytes < 4.5 * 1024 * 1024, `list is ${(list.bytes / 1048576).toFixed(1)} MB, over Vercel's 4.5 MB response limit`)
} catch (error) {
  failure = error
} finally {
  server?.closeAllConnections()
  server?.close()
  removeContainer(name)
}
if (failure) console.error(failure.message)
process.exit(failure ? 1 : 0)
