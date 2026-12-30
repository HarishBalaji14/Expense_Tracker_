import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startApp, type TestApp } from '../helpers/server'

// A fake OpenAI-compatible provider: no real AI calls, no cost, no network.
let provider: Server
let app: TestApp
let respond = { status: 200, body: '' }
let seen: any

const answer = (content: unknown) => ({ status: 200, body: JSON.stringify({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] }) })

beforeAll(async () => {
  provider = createServer((req, res) => {
    let data = ''
    req.on('data', (chunk) => { data += chunk })
    req.on('end', () => {
      seen = { path: req.url, auth: req.headers.authorization, body: JSON.parse(data) }
      res.writeHead(respond.status, { 'content-type': 'application/json' }).end(respond.body)
    })
  })
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve))
  app = await startApp({ GROQ_API_KEY: 'fake-key', AI_BASE_URL: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1/`, AI_MODEL: 'fake-model' })
  await app.login()
})
afterAll(async () => { await app.stop(); provider.close() })

const parse = (phrase = 'idli 40', categories: unknown = ['Food']) => app.call('POST', '/api/parse', { phrase, categories })

describe('AI classification', () => {
  it('sends only the phrase and categories and returns the classification', async () => {
    respond = answer({ item: 'Idli', category: 'Food', kind: 'expense', payment_mode: 'upi', amount: 999999 })
    expect(await parse()).toMatchObject({ status: 200, body: { item: 'Idli', category: 'Food', kind: 'expense', payment_mode: 'upi' } })
    expect(seen).toMatchObject({ path: '/v1/chat/completions', auth: 'Bearer fake-key' })
    expect(seen.body.messages.at(-1)).toEqual({ role: 'user', content: 'idli 40' })
  })

  it('discards anything outside the allowed values', async () => {
    respond = answer({ item: 'x'.repeat(500), category: 'Invented', kind: 'theft', payment_mode: 'gold' })
    const { body } = await parse()
    expect(body).toEqual({ item: 'x'.repeat(160), category: null, kind: null, payment_mode: null })
  })

  it.each([
    ['provider error', { status: 429, body: '{}' }],
    ['empty reply', { status: 200, body: '{}' }],
    ['non-JSON reply', { status: 200, body: 'oops' }],
    ['non-JSON content', answer('not json')],
    ['null content', answer('null')],
  ])('degrades to a 503 on %s', async (_name, reply) => {
    respond = reply
    expect((await parse()).status).toBe(503)
  })

  it.each(['', '   ', 'x'.repeat(501)])('rejects phrase %#', async (phrase) => {
    expect((await parse(phrase)).status).toBe(400)
  })

  it('filters and caps the category list', async () => {
    respond = answer({})
    await parse('a', [1, null, ...Array.from({ length: 100 }, (_, i) => `c${i}`)])
    expect(seen.body.messages[0].content).toContain('"c59"')
    expect(seen.body.messages[0].content).not.toContain('"c60"')
  })
})
