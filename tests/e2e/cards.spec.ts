import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, ledger, nav, quickEntry, save, seed, test } from './fixtures'

test.beforeEach(async ({ page }) => { await page.goto('/') })

async function addCard(page: Page) {
  await nav(page, 'Settings')
  await page.getByRole('button', { name: 'Add credit card' }).click()
  await page.getByLabel('Card name').fill('SBI SimplyClick')
  await page.getByLabel('Credit limit (₹)').fill('20000')
  await page.getByLabel('Billing day (1–28)').fill('21')
  await page.getByLabel('Due day (1–28)').fill('10')
  await page.getByRole('button', { name: 'Save card' }).click()
  await expect(page.getByText('Credit card saved.')).toBeVisible()
}
const figure = (page: Page, label: string) => page.locator('.dues-figures > div', { hasText: label }).locator('strong')

test('card spending is owed, and paying the bill clears it without counting twice', async ({ page }) => {
  await seed(page, { item: 'Salary', amount: 50000, kind: 'income', category: 'Salary' }, { item: 'Rent', amount: 10000 })
  await addCard(page)
  await nav(page, 'Overview')
  await quickEntry(page, 'groceries 8000 card')
  await expect(page.getByRole('combobox', { name: 'Payment' })).toContainText('SBI SimplyClick (credit)')
  await save(page)
  await expect(figure(page, 'Cash you hold')).toHaveText('₹40,000')
  await expect(figure(page, 'Owed on credit cards')).toHaveText('₹8,000')
  await expect(figure(page, 'Free to spend')).toHaveText('₹32,000')
  await expect(page.locator('.transaction-row.credit-row')).toContainText('Credit · SBI SimplyClick')

  await quickEntry(page, 'credit card bill 8000')
  await expect(page.getByLabel('Bill paid to card').locator('option:checked')).toHaveText('SBI SimplyClick')
  await save(page)
  await expect(figure(page, 'Cash you hold')).toHaveText('₹32,000')
  await expect(figure(page, 'Owed on credit cards')).toHaveText('₹0')
  await expect(figure(page, 'Free to spend')).toHaveText('₹32,000')
})

test('earlier card entries can be linked, filtered and are accessible', async ({ page }) => {
  await seed(page, { item: 'Shoes', payment_mode: 'card' }, { item: 'Fuel', payment_mode: 'card' }, { item: 'Tea' })
  await addCard(page)
  await page.getByText('2 earlier card entries').click()
  await page.getByRole('checkbox', { name: /Fuel/ }).uncheck()
  await page.getByRole('button', { name: 'Link 1 to SBI SimplyClick' }).click()
  await expect(page.getByText('1 entries linked to SBI SimplyClick.')).toBeVisible()

  const violations = async () => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.map((v) => `${v.id} ${v.nodes[0].target}`)
  await page.getByRole('button', { name: 'Edit SBI SimplyClick' }).click()
  expect(await violations()).toEqual([])
  await nav(page, 'Transactions')
  await page.getByRole('button', { name: 'Credit card', exact: true }).click()
  await expect(ledger(page)).toHaveCount(1)
  await expect(ledger(page)).toContainText('Shoes')
  await page.waitForTimeout(500)
  expect(await violations()).toEqual([])
  await nav(page, 'Overview')
  await expect(figure(page, 'Owed on credit cards')).toHaveText('₹25')
  await page.waitForTimeout(500)
  expect(await violations()).toEqual([])
  await nav(page, 'Analysis')
  await expect(page.getByRole('heading', { name: 'Cash and credit spending' })).toBeVisible()
})

test('phone: the dues tile and card settings fit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await addCard(page)
  // Linux and Android fall back to wider fonts than Windows, so check with one too.
  await page.addStyleTag({ content: 'body, button, input, select, textarea { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' })
  for (const name of ['Settings', 'Overview', 'Transactions', 'Analysis', 'Import', 'Rules & learning']) {
    await nav(page, name)
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      await page.waitForTimeout(300)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${width}px`).toBeLessThanOrEqual(1)
    }
    await page.setViewportSize({ width: 390, height: 844 })
  }
})
