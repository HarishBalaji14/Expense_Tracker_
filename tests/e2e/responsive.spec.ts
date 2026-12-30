import { expect, nav, seed, test } from './fixtures'

const pages = ['Overview', 'Transactions', 'Analysis', 'Import', 'Rules & learning', 'Settings']

test('every page is reachable and does not scroll sideways', async ({ page }) => {
  await seed(page, {}, { item: 'A very long merchant name that keeps going and going', amount: 12345678 })
  await page.goto('/')
  for (const name of pages) {
    await nav(page, name)
    await expect(page.locator('.page-heading h1')).toBeVisible()
    await page.waitForTimeout(300)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `${name} overflows horizontally`).toBeLessThanOrEqual(1)
  }
})
