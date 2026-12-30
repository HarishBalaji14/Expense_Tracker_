import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { row, startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { app = await startApp(); await app.login() })
afterAll(() => app.stop())
beforeEach(() => app.reset())

const card = { name: 'SBI SimplyClick', credit_limit: 20000, billing_day: 21, due_day: 10, opening_balance: 0, opening_date: '2026-12-21' }
const add = async () => (await app.call('POST', '/api/cards', card)).body.id as string
const entries = async () => (await app.call('GET', '/api/transactions')).body.transactions

describe('credit cards', () => {
  it('can be added, edited and listed', async () => {
    const id = await add()
    expect((await app.call('PUT', '/api/cards', { ...card, id, credit_limit: 30000 })).status).toBe(200)
    expect((await app.call('GET', '/api/cards')).body.cards).toEqual([{ ...card, id, credit_limit: 30000 }])
  })

  it.each([{ name: '' }, { credit_limit: 0 }, { billing_day: 29 }, { due_day: 0 }, { opening_balance: -1 }, { opening_date: '2026-02-30' }])('refuses %j', async (change) => {
    expect((await app.call('POST', '/api/cards', { ...card, ...change })).status).toBe(400)
  })

  it('stores the card on an entry, and an update that omits it leaves it alone', async () => {
    const id = await add()
    await app.call('POST', '/api/transactions', { transactions: [row({ card_id: id, payment_mode: 'upi' })] })
    const [saved] = await entries()
    expect(saved).toMatchObject({ card_id: id, payment_mode: 'card' })
    await app.call('PUT', `/api/transactions/${saved.id}`, row({ amount: 30 }))
    expect((await entries())[0]).toMatchObject({ amount: 30, card_id: id })
    await app.call('PUT', `/api/transactions/${saved.id}`, row({ card_id: null }))
    expect((await entries())[0].card_id).toBeNull()
  })

  it('refuses a card that does not exist', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const card_id of ['nope', '00000000-0000-0000-0000-000000000000']) {
      expect((await app.call('POST', '/api/transactions', { transactions: [row({ card_id })] })).status).toBe(400)
    }
  })

  it('links earlier entries, and keeps them when the card is removed', async () => {
    const id = await add()
    await app.call('POST', '/api/transactions', { transactions: [row({ payment_mode: 'card' }), row({ item: 'Card bill', kind: 'transfer', category: null, payment_mode: 'card' })] })
    const ids = (await entries()).map((item: { id: string }) => item.id)
    expect((await app.call('POST', '/api/card-assignments', { card_id: id, ids })).body).toEqual({ updated: 2 })
    const linked = await entries()
    expect(linked.map((item: { card_id: string }) => item.card_id)).toEqual([id, id])
    expect(linked.find((item: { kind: string }) => item.kind === 'transfer').payment_mode).toBeNull()
    expect((await app.call('DELETE', '/api/cards', { id })).status).toBe(200)
    expect((await entries()).map((item: { card_id: string | null }) => item.card_id)).toEqual([null, null])
  })
})
