import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, nav, quickEntry, seed, test } from './fixtures'

async function violations(page: Page) {
  await page.waitForTimeout(800)
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  return result.violations.flatMap((v) => v.nodes.map((node) => `${v.id}: ${node.target} ${node.any[0]?.message ?? ''}`))
}

const rows = [{}, { item: 'Salary', amount: 5000, kind: 'income', category: 'Salary' }, { item: 'SIP', amount: 100, kind: 'investment', category: 'Investments' },
  { item: 'Pot', amount: 50, kind: 'savings', category: 'Savings' }, { item: 'Card bill', amount: 70, kind: 'transfer', category: null }]

for (const width of [1280, 390]) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 844 } })

    for (const name of ['Overview', 'Transactions', 'Analysis', 'Import', 'Rules & learning', 'Settings']) {
      test(`${name} has no accessibility violations`, async ({ page }) => {
        await page.goto('/')
        await seed(page, ...rows)
        await page.reload()
        await nav(page, name)
        if (name === 'Transactions') await page.getByRole('button', { name: 'All transactions' }).click()
        expect(await violations(page)).toEqual([])
      })
    }

    test('menu has names and sign out is available', async ({ page }) => {
      await page.goto('/')
      await expect(page.getByRole('navigation').getByRole('button', { name: 'Settings' })).toBeVisible()
      await page.getByRole('button', { name: 'Sign out' }).click({ trial: true })
    })

    test('entry preview and duplicate pop-up', async ({ page }) => {
      await page.goto('/')
      await seed(page, {})
      await page.reload()
      await quickEntry(page, 'tea 25, mystery')
      expect(await violations(page)).toEqual([])
      await page.getByLabel('Item').nth(1).fill('Tea')
      await page.getByLabel('Amount (₹)').nth(1).fill('25')
      await page.getByLabel('Category').nth(1).selectOption('Food')
      await page.getByRole('button', { name: 'Save transaction' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(await violations(page)).toEqual([])
    })
  })
}

test('sign-in screen', async ({ page }) => {
  await page.context().clearCookies()
  await page.goto('/')
  expect(await violations(page)).toEqual([])
})
