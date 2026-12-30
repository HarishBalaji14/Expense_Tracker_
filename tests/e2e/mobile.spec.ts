import { expect, nav, seed, test } from './fixtures'

test('phone: tabs sit at the bottom and the ledger shows every amount', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/')
  await seed(page, { item: 'Groceries for the whole month', amount: 123456 })
  await page.reload()

  const tabs = await page.getByRole('navigation').boundingBox()
  expect(tabs!.y + tabs!.height).toBeGreaterThan(770)
  expect(tabs!.width).toBeGreaterThan(350)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport()
  await expect(page.getByRole('list').getByText('Food')).toBeVisible()

  await nav(page, 'Transactions')
  const amount = page.locator('.ledger-table tbody .cell-amount')
  await amount.evaluate((cell) => cell.scrollIntoView({ block: "center" }))
  await expect(amount).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: /^Edit Groceries/ }).click()
  const field = page.getByLabel('Amount', { exact: true })
  await field.scrollIntoViewIfNeeded()
  await expect(field).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
})

test('desktop: the sidebar colour reaches the bottom of a long page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 })
  await page.goto('/')
  const [bar, height] = await Promise.all([page.locator('.sidebar').boundingBox(), page.evaluate(() => document.documentElement.scrollHeight)])
  expect(bar!.height).toBeGreaterThanOrEqual(height - 1)
})
