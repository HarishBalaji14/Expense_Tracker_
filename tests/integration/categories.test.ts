import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { row, startApp, type TestApp } from '../helpers/server'

let app: TestApp
beforeAll(async () => { app = await startApp(); await app.login() })
afterAll(() => app.stop())
beforeEach(async () => {
  app.reset()
  await app.call('POST', '/api/categories', { name: 'Pets' })
  await app.call('POST', '/api/transactions', { transactions: [row({ item: 'Vet', category: 'Pets' })] })
  await app.call('PUT', '/api/budgets', { category_name: 'Pets', period_type: 'calendar_month', amount: 100 })
  await app.call('POST', '/api/rules', { phrase: 'vet', normalized_match: 'vet', item: 'Vet', category_name: 'Pets', kind: 'expense' })
})

const names = async () => (await app.call('GET', '/api/categories')).body.categories as string[]
const entry = async () => (await app.call('GET', '/api/transactions')).body.transactions[0]
const remove = (name: string, moveTo: string | null = null) => app.call('POST', '/api/categories/delete', { name, moveTo })

describe('deleting a category', () => {
  it('moves its entries and rules, and removes its budget', async () => {
    expect((await remove('Pets', 'Personal')).status).toBe(200)
    expect(await names()).not.toContain('Pets')
    expect(await entry()).toMatchObject({ item: 'Vet', amount: 25, category: 'Personal' })
    expect((await app.call('GET', '/api/rules')).body.rules[0].category_name).toBe('Personal')
    expect((await app.call('GET', '/api/budgets')).body.budgets).toEqual([])
  })

  it('can leave entries uncategorized, and the name can be added again', async () => {
    expect((await remove('Pets')).status).toBe(200)
    expect((await entry()).category).toBeNull()
    expect((await app.call('GET', '/api/rules')).body.rules).toEqual([])
    expect((await app.call('POST', '/api/categories', { name: 'Pets' })).status).toBe(201)
  })

  it.each([['Salary', null, 400], ['Savings', null, 400], ['Pets', 'Pets', 400], ['Pets', 'Nope', 404], ['Nope', null, 404]])(
    'refuses %s -> %s and changes nothing', async (name, moveTo, status) => {
      expect((await remove(name, moveTo)).status).toBe(status)
      expect(await names()).toContain('Pets')
      expect((await entry()).category).toBe('Pets')
    })
})
