import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { row, startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { app = await startApp(); await app.login(); app.reset() })
afterAll(() => app.stop())

describe('bad requests', () => {
  it('answers malformed JSON with 400', async () => {
    expect((await app.call('POST', '/api/session/login', undefined, { raw: '{bad', cookie: null })).status).toBe(400)
  })

  it('answers an oversized body with 413', async () => {
    expect((await app.call('POST', '/api/transactions', { pad: 'x'.repeat(6 * 1024 * 1024) })).status).toBe(413)
  })

  it('refuses an import whose total is too large', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [row({ amount: 999999999999 }), row({ amount: 999999999999 })]
    expect((await app.call('POST', '/api/import', { filename: 'big.csv', rows })).status).toBe(400)
    expect(app.sql('SELECT count(*) FROM import_batches')).toBe('0')
  })
})
