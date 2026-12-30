import { test as base, expect, type Page } from '@playwright/test'
import { resetData } from '../helpers/db.mjs'

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

/** Every test starts with an empty ledger and fails on any uncaught page error. */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [async ({ page }, use) => {
    resetData('paisa-test-e2e')
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await use(errors)
    expect(errors, 'uncaught errors in the page').toEqual([])
  }, { auto: true }],
})
export { expect }

export async function seed(page: Page, ...rows: Record<string, unknown>[]) {
  const transactions = rows.map((row) => ({ occurred_on: today(), item: 'Tea', amount: 25, currency: 'INR', kind: 'expense', category: 'Food', payment_mode: 'upi', ...row }))
  const response = await page.request.post('/api/transactions', { data: { transactions } })
  expect(response.status()).toBe(201)
}

const NAV = ['Overview', 'Transactions', 'Analysis', 'Import', 'Rules & learning', 'Settings']
export const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button').nth(NAV.indexOf(name)).click()

export async function quickEntry(page: Page, phrase: string) {
  await page.getByLabel('Describe a transaction').fill(phrase)
  await page.getByRole('button', { name: 'Review entry' }).click()
  await expect(page.getByText('Check before saving')).toBeVisible()
}

export const metric = (page: Page, label: string) => page.locator('.metric-card', { has: page.getByText(label, { exact: true }) }).locator('.metric-value')
export const ledger = (page: Page) => page.locator('.ledger-table tbody tr')
export const save = (page: Page) => page.getByRole('button', { name: 'Save transaction' }).click()
