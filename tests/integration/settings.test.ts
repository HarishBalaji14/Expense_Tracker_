import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { row, startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { app = await startApp(); await app.login() })
beforeEach(() => app.reset())
afterAll(() => app.stop())

const categories = async () => (await app.call('GET', '/api/categories')).body.categories as string[]
const rule = { phrase: 'Amma', normalized_match: 'amma', item: 'Family transfer', category_name: 'Family transfers', kind: 'expense' }
const correction = { original_phrase: 'chai 10', normalized_item: 'chai', item: 'Tea', category_name: 'Food', kind: 'expense', payment_mode: null }

describe('categories', () => {
  it('adds at the end and rejects duplicates and bad names', async () => {
    expect((await app.call('POST', '/api/categories', { name: ' Pets ' })).status).toBe(201)
    expect((await categories()).at(-1)).toBe('Pets')
    expect((await app.call('POST', '/api/categories', { name: 'Pets' })).status).toBe(409)
    for (const name of ['', '  ', 'x'.repeat(81), 5]) expect((await app.call('POST', '/api/categories', { name })).status).toBe(400)
  })

  it('renames everywhere the category is used', async () => {
    await app.call('POST', '/api/transactions', { transactions: [row()] })
    await app.call('PUT', '/api/budgets', { category_name: 'Food', period_type: 'calendar_month', amount: 100 })
    await app.call('POST', '/api/rules', { ...rule, category_name: 'Food' })
    await app.call('POST', '/api/corrections', correction)
    expect((await app.call('POST', '/api/categories/rename', { oldName: 'Food', newName: 'Meals' })).status).toBe(200)
    for (const table of ['transactions', 'budgets', 'keyword_rules', 'corrections']) {
      expect(app.sql(`SELECT category_name FROM ${table}`), table).toBe('Meals')
    }
  })

  it('leaves data untouched when a rename fails', async () => {
    await app.call('POST', '/api/transactions', { transactions: [row()] })
    expect((await app.call('POST', '/api/categories/rename', { oldName: 'Food', newName: 'Travel' })).status).toBe(409)
    expect((await app.call('POST', '/api/categories/rename', { oldName: 'Nope', newName: 'Other' })).status).toBe(404)
    expect((await app.call('POST', '/api/categories/rename', { oldName: '', newName: 'Other' })).status).toBe(400)
    expect(app.sql('SELECT category_name FROM transactions')).toBe('Food')
  })
})

describe('budgets and salary cycle', () => {
  it('upserts per category and period', async () => {
    const budget = { category_name: 'Food', period_type: 'calendar_month', amount: 100 }
    await app.call('PUT', '/api/budgets', budget)
    await app.call('PUT', '/api/budgets', { ...budget, amount: 200 })
    await app.call('PUT', '/api/budgets', { ...budget, period_type: 'salary_cycle' })
    expect((await app.call('GET', '/api/budgets')).body.budgets).toEqual([{ ...budget, amount: 200 }, { ...budget, period_type: 'salary_cycle' }])
  })

  it.each([{ amount: 0 }, { amount: 'x' }, { period_type: 'weekly' }, { category_name: '' }])('rejects budget %j', async (bad) => {
    expect((await app.call('PUT', '/api/budgets', { category_name: 'Food', period_type: 'calendar_month', amount: 1, ...bad })).status).toBe(400)
  })

  it.each([[1, 200], [28, 200], [0, 400], [29, 400], [1.5, 400], ['x', 400]])('cycle start %s -> %i', async (day, status) => {
    expect((await app.call('PUT', '/api/settings', { salary_cycle_start_day: day })).status).toBe(status)
    if (status === 200) expect((await app.call('GET', '/api/settings')).body.salary_cycle_start_day).toBe(day)
  })
})

describe('learning', () => {
  it('upserts rules and corrections by their normalised key', async () => {
    await app.call('POST', '/api/rules', rule)
    await app.call('POST', '/api/rules', { ...rule, item: 'Mum' })
    await app.call('POST', '/api/corrections', correction)
    await app.call('POST', '/api/corrections', { ...correction, item: 'Chai' })
    expect((await app.call('GET', '/api/rules')).body.rules).toMatchObject([{ normalized_match: 'amma', item: 'Mum' }])
    expect((await app.call('GET', '/api/corrections')).body.corrections).toMatchObject([{ normalized_item: 'chai', item: 'Chai' }])
  })

  it('rejects incomplete or invalid input', async () => {
    for (const bad of [{ ...rule, phrase: '' }, { ...rule, kind: 'x' }, { ...rule, category_name: ' ' }]) {
      expect((await app.call('POST', '/api/rules', bad)).status).toBe(400)
    }
    for (const bad of [{ ...correction, item: '' }, { ...correction, kind: 'x' }, { ...correction, payment_mode: 'x' }]) {
      expect((await app.call('POST', '/api/corrections', bad)).status).toBe(400)
    }
  })
})

it('returns JSON 404 for unknown API routes', async () => {
  expect(await app.call('GET', '/api/nope')).toMatchObject({ status: 404, body: { error: 'API endpoint not found.' } })
})
