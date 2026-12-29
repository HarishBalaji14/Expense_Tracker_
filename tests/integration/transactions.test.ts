import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { row, startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { app = await startApp(); await app.login() })
beforeEach(() => app.reset())
afterAll(() => app.stop())

const list = async () => (await app.call('GET', '/api/transactions')).body.transactions
const create = (...rows: unknown[]) => app.call('POST', '/api/transactions', { transactions: rows })
const count = () => Number(app.sql('SELECT count(*) FROM transactions'))

describe('CRUD', () => {
  it('creates, lists newest first, updates and deletes', async () => {
    const created = await create(row({ occurred_on: '2026-12-01', item: '  Old  ' }), row({ occurred_on: '2026-12-09', item: 'New', amount: '12.345' }))
    expect(created.status).toBe(201)
    let rows = await list()
    expect(rows.map((r: any) => [r.item, r.amount])).toEqual([['New', 12.35], ['Old', 25]])

    const update = await app.call('PUT', `/api/transactions/${rows[0].id}`, row({ item: 'Changed', amount: 99, notes: 'n' }))
    expect(update.status).toBe(200)
    expect((await list()).find((r: any) => r.id === rows[0].id)).toMatchObject({ item: 'Changed', amount: 99, notes: 'n' })

    expect((await app.call('DELETE', `/api/transactions/${rows[0].id}`)).status).toBe(200)
    rows = await list()
    expect(rows).toHaveLength(1)
  })

  it('applies defaults and never gives a transfer a category', async () => {
    await create({ occurred_on: '2026-12-01', item: 'Bill', amount: 5, kind: 'transfer', category: 'Food' })
    expect((await list())[0]).toMatchObject({ currency: 'INR', category: null, payment_mode: null, source: 'manual', notes: null })
  })

  it('truncates long notes', async () => {
    await create(row({ notes: 'n'.repeat(5000) }))
    expect((await list())[0].notes).toHaveLength(1000)
  })

  it.each(['00000000-0000-0000-0000-000000000000', 'not-a-uuid'])('handles unknown id %s without a 500', async (id) => {
    const expected = id === 'not-a-uuid' ? 400 : 404
    expect((await app.call('DELETE', `/api/transactions/${id}`)).status).toBe(expected)
    expect((await app.call('PUT', `/api/transactions/${id}`, row())).status).toBe(expected)
  })

  it('stores hostile text literally', async () => {
    const item = "'); DROP TABLE transactions; -- <img src=x onerror=alert(1)> ✓ தமிழ்"
    await create(row({ item, category: "x' OR '1'='1" }))
    expect((await list())[0]).toMatchObject({ item, category: "x' OR '1'='1" })
  })
})

describe('validation', () => {
  it.each<[string, unknown]>([
    ['null row', null],
    ['string row', 'tea'],
    ['bad date', row({ occurred_on: '2026-02-30' })],
    ['date format', row({ occurred_on: '15/12/2026' })],
    ['empty item', row({ item: '   ' })],
    ['long item', row({ item: 'x'.repeat(161) })],
    ['numeric item', row({ item: 5 })],
    ['zero amount', row({ amount: 0 })],
    ['negative amount', row({ amount: -1 })],
    ['text amount', row({ amount: 'abc' })],
    ['huge amount', row({ amount: 1e13 })],
    ['amount rounding to zero', row({ amount: 0.001 })],
    ['unknown kind', row({ kind: 'gift' })],
    ['unknown payment mode', row({ payment_mode: 'cheque' })],
    ['long category', row({ category: 'x'.repeat(81) })],
    ['lowercase currency', row({ currency: 'inr' })],
  ])('rejects %s', async (_name, bad) => {
    expect((await create(bad)).status).toBe(400)
    expect(count()).toBe(0)
  })

  it.each([undefined, {}, { transactions: [] }, { transactions: 'x' }])('rejects body %j', async (body) => {
    expect((await app.call('POST', '/api/transactions', body)).status).toBe(400)
  })

  it('accepts 5,000 rows and refuses 5,001', async () => {
    const rows = Array.from({ length: 5001 }, (_, i) => row({ item: `n${i}` }))
    expect((await create(...rows)).status).toBe(400)
    expect((await create(...rows.slice(1))).status).toBe(201)
    expect(count()).toBe(5000)
    expect(await list()).toHaveLength(5000)
  })

  it('saves nothing when any row is invalid', async () => {
    expect((await create(row(), row({ amount: -1 }))).status).toBe(400)
    expect(count()).toBe(0)
  })
})

describe('import', () => {
  const load = (body: Record<string, unknown>) => app.call('POST', '/api/import', body)

  it('records the batch and links its rows', async () => {
    const reply = await load({ filename: 'a.xlsx', sourceTotal: 30, rows: [row({ amount: 10, source: 'import' }), row({ amount: 20.5, source: 'import' })] })
    expect(reply).toMatchObject({ status: 201, body: { imported: 2, importedTotal: 30.5 } })
    expect(app.sql('SELECT filename, row_count, source_total, imported_total FROM import_batches')).toBe('a.xlsx|2|30.00|30.50')
    expect((await list()).every((r: any) => r.import_batch_id && r.source === 'import')).toBe(true)
  })

  it('rolls back the batch if the database rejects a row', async () => {
    expect((await load({ filename: 'a.csv', rows: [row(), row({ amount: 0.001 })] })).status).toBe(400)
    expect(count()).toBe(0)
    expect(app.sql('SELECT count(*) FROM import_batches')).toBe('0')
  })

  it.each<Record<string, unknown>>([
    { rows: [row()] },
    { filename: '', rows: [row()] },
    { filename: 'x'.repeat(256), rows: [row()] },
    { filename: 'a', rows: [] },
    { filename: 'a', rows: [row()], sourceTotal: -1 },
    { filename: 'a', rows: [row()], sourceTotal: 'abc' },
  ])('rejects invalid request %#', async (body) => {
    expect((await load(body)).status).toBe(400)
  })
})

describe('summary', () => {
  it('groups by type and category with inclusive dates', async () => {
    await create(
      row({ occurred_on: '2026-12-01', amount: 10 }), row({ occurred_on: '2026-12-31', amount: 15 }),
      row({ occurred_on: '2027-01-01', amount: 99 }), row({ occurred_on: '2026-12-05', amount: 7, category: null }),
    )
    const { body } = await app.call('POST', '/api/summary', { startDate: '2026-12-01', endDate: '2026-12-31' })
    expect(body.summary).toEqual([
      { kind: 'expense', category_name: 'Food', total: 25, transaction_count: 2 },
      { kind: 'expense', category_name: 'Uncategorized', total: 7, transaction_count: 1 },
    ])
  })

  it.each([{}, { startDate: '2026-12-02', endDate: '2026-12-01' }, { startDate: 'x', endDate: 'y' }])('rejects range %j', async (body) => {
    expect((await app.call('POST', '/api/summary', body)).status).toBe(400)
  })
})

it('keeps every row under concurrent writes', async () => {
  const replies = await Promise.all(Array.from({ length: 100 }, (_, i) => create(row({ item: `c${i}` }))))
  expect(replies.every((reply) => reply.status === 201)).toBe(true)
  expect(count()).toBe(100)
})
