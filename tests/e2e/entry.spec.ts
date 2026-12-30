import type { Page } from '@playwright/test'
import { expect, ledger, metric, nav, quickEntry, save, seed, test, today } from './fixtures'

test.beforeEach(async ({ page }) => { await page.goto('/') })

test('quick entry: preview, save, persist across reload', async ({ page }) => {
  await quickEntry(page, 'tea 25, curd 10')
  await page.getByRole('button', { name: 'Save transaction' }).click()
  await expect(page.getByText('2 entries saved.')).toBeVisible()
  await expect(metric(page, 'Spent')).toHaveText('₹35')
  await page.reload()
  await expect(metric(page, 'Spent')).toHaveText('₹35')
})

test('will not save an entry without an amount or category', async ({ page }) => {
  await quickEntry(page, 'mystery thing')
  await save(page)
  await expect(page.getByText(/Add an item, date, valid amount, and category/)).toBeVisible()
  expect((await (await page.request.get('/api/transactions')).json()).transactions).toHaveLength(0)
})

test('manual entry and learned correction', async ({ page }) => {
  await quickEntry(page, 'chai 10')
  await page.getByLabel('Item').fill('Masala tea')
  await page.getByLabel('Category').selectOption('Food')
  await save(page)
  await expect(page.getByText('Transaction saved.')).toBeVisible()
  await quickEntry(page, 'chai 12')
  await expect(page.getByLabel('Item')).toHaveValue('Masala tea')
})

const count = async (page: Page) => (await (await page.request.get('/api/transactions')).json()).transactions.length
const popup = (page: Page) => page.getByRole('dialog', { name: 'Is this a new entry or a duplicate?' })

test('a matching entry asks: new or duplicate', async ({ page }) => {
  await seed(page, {})
  await page.reload()
  await quickEntry(page, 'tea 25')
  await expect(page.getByText(/Possible duplicate: Tea/)).toBeVisible()
  await save(page)
  await expect(popup(page).getByRole('row', { name: /Already saved.*Tea.*₹25/ })).toBeVisible()
  await popup(page).getByRole('button', { name: 'Go back' }).click()
  await expect(page.getByText('Check before saving')).toBeVisible()

  await save(page)
  await popup(page).getByRole('button', { name: /duplicate/ }).click()
  await expect(page.getByText('Duplicate discarded. Nothing was saved.')).toBeVisible()
  expect(await count(page)).toBe(1)

  await quickEntry(page, 'tea 25')
  await save(page)
  await popup(page).getByRole('button', { name: /It is new/ }).click()
  await expect(page.getByText('Transaction saved.')).toBeVisible()
  expect(await count(page)).toBe(2)
})

test('the same item and amount on another date is not a duplicate', async ({ page }) => {
  await seed(page, { occurred_on: '2020-01-01' })
  await page.reload()
  await quickEntry(page, 'tea 25')
  await expect(page.getByText(/Possible duplicate/)).toBeHidden()
  await save(page)
  await expect(page.getByText('Transaction saved.')).toBeVisible()
  await expect(popup(page)).toBeHidden()
})

test('editing from Recent activity is not a duplicate of itself and keeps notes', async ({ page }) => {
  await seed(page, { notes: 'with Ravi', source: 'import' })
  await page.reload()
  await page.getByRole('button', { name: 'Edit Tea' }).click()
  await page.getByLabel('Payment').selectOption('cash')
  await page.getByRole('button', { name: 'Update transaction' }).click()
  await expect(page.getByText('Transaction saved.')).toBeVisible()
  const { transactions } = await (await page.request.get('/api/transactions')).json()
  expect(transactions).toEqual([expect.objectContaining({ payment_mode: 'cash', notes: 'with Ravi', source: 'import' })])
})

test('editing a ledger row into a copy of another asks first', async ({ page }) => {
  await seed(page, {}, { item: 'Bus' })
  await page.reload()
  await nav(page, 'Transactions')
  await page.getByRole('button', { name: 'Edit Bus' }).click()
  await page.locator('.ledger-editing').getByLabel('Item').fill('Tea')
  await page.getByRole('button', { name: 'Save row' }).click()
  await popup(page).getByRole('button', { name: /duplicate/ }).click()
  await expect(page.getByText('Duplicate discarded. The row was not changed.')).toBeVisible()
  await expect(ledger(page).filter({ hasText: 'Bus' })).toHaveCount(1)
})

test('salary is recorded once per month and updated, not doubled', async ({ page }) => {
  for (const amount of ['50000', '60000']) {
    await page.getByRole('button', { name: 'Add salary' }).first().click()
    await page.getByLabel('Salary amount').fill(amount)
    await page.getByRole('button', { name: 'Save salary' }).click()
    await expect(page.getByText('Salary recorded.')).toBeVisible()
  }
  await expect(page.getByText(/Of ₹60,000 income/)).toBeVisible()
})

test('totals keep the six types apart', async ({ page }) => {
  await seed(page,
    { item: 'Salary', amount: 10000, kind: 'income', category: 'Salary' }, { item: 'Food', amount: 1000 },
    { item: 'SIP', amount: 2000, kind: 'investment', category: 'Investments' }, { item: 'Pot', amount: 500, kind: 'savings', category: 'Savings' },
    { item: 'Bill', amount: 3000, kind: 'transfer', category: null }, { item: 'Redeem', amount: 700, kind: 'withdrawal', category: 'Investments' })
  await page.reload()
  await expect(metric(page, 'Spent')).toHaveText('₹1,000')
  await expect(metric(page, 'Investments + savings')).toHaveText('₹2,500')
  await expect(metric(page, 'Remaining')).toHaveText('₹6,500')
  await expect(metric(page, 'Savings rate')).toHaveText('65%')
})

test('ledger: edit in place, search, filter and delete', async ({ page }) => {
  await seed(page, { item: 'Tea' }, { item: 'Bus', amount: 40, category: 'Travel' }, { item: 'Old', occurred_on: '2020-01-01' })
  await page.reload()
  await nav(page, 'Transactions')
  await expect(ledger(page)).toHaveCount(2) // current month spending by default
  await page.getByRole('button', { name: 'All transactions' }).click()
  await expect(ledger(page)).toHaveCount(3)

  await page.getByPlaceholder('Search all fields').fill('travel')
  await expect(ledger(page)).toHaveCount(1)
  await page.getByPlaceholder('Search all fields').fill('')

  await page.getByRole('button', { name: 'Edit Bus' }).click()
  const editing = page.locator('.ledger-editing')
  await editing.getByLabel('Amount').fill('55')
  await editing.getByLabel('Notes').fill('return trip')
  await page.getByRole('button', { name: 'Save row' }).click()
  await expect(page.getByText('Transaction updated.')).toBeVisible()
  await page.reload()
  await nav(page, 'Transactions')
  await expect(ledger(page).filter({ hasText: 'return trip' })).toContainText('₹55')

  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('button', { name: 'Delete Bus' }).click()
  await expect(ledger(page)).toHaveCount(2)
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Delete Bus' }).click()
  await expect(ledger(page)).toHaveCount(1)
})

test('stored script and HTML are shown as text, never executed', async ({ page }) => {
  const item = '<img src=x onerror="window.__pwned=1">'
  await seed(page, { item, notes: '<script>window.__pwned=1</script>', occurred_on: today() })
  await page.reload()
  await nav(page, 'Transactions')
  await expect(ledger(page)).toContainText(item)
  await nav(page, 'Analysis')
  await expect(page.getByRole('heading', { name: 'Pivot analysis' })).toBeVisible()
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined()
})
