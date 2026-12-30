import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, nav, quickEntry, seed, test } from './fixtures'

const signInScreen = (page: Page) => page.getByRole('heading', { name: 'Welcome back.' })
/** The sign-in form and nothing from the tracker. */
async function expectSignedOut(page: Page) {
  await expect(signInScreen(page)).toBeVisible()
  await expect(page.locator('.app-shell')).toHaveCount(0)
  await expect(page.getByText('Secret merchant')).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await seed(page, { item: 'Secret merchant' })
  await page.reload()
  await expect(page.locator('.app-shell')).toBeVisible()
})

test('an expired session returns to the sign-in screen on the next request', async ({ page }) => {
  await nav(page, 'Settings')
  await page.context().clearCookies()
  await page.getByLabel('Start day').selectOption('5')
  await expectSignedOut(page)
  await expect(page.getByRole('alert')).toHaveText('Your session has ended. Sign in again.')
})

test('an idle page notices a session that ended elsewhere when it regains focus', async ({ page }) => {
  await page.context().clearCookies()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expectSignedOut(page)
})

test('an idle page re-checks the session every minute', async ({ page }) => {
  await page.clock.install()
  await page.reload()
  await expect(page.locator('.app-shell')).toBeVisible()
  await page.context().clearCookies()
  await page.clock.runFor(61_000)
  await expectSignedOut(page)
})

test('no address shows the tracker without a session', async ({ page }) => {
  await page.context().clearCookies()
  for (const path of ['/', '/transactions', '/settings', '/anything?page=analysis']) {
    await page.goto(path)
    await expectSignedOut(page)
  }
})

test('the content security policy blocks nothing the app needs', async ({ page }) => {
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (event) => {
    ((window as { __csp?: string[] }).__csp ??= []).push(`${event.violatedDirective} ${event.blockedURI}`)
  }))
  await page.reload()
  for (const name of ['Overview', 'Transactions', 'Analysis', 'Import', 'Settings']) {
    await nav(page, name)
    await page.waitForTimeout(500)
  }
  await nav(page, 'Transactions')
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()])
  await quickEntry(page, 'tea 25')
  expect(await page.evaluate(() => (window as { __csp?: string[] }).__csp ?? [])).toEqual([])
})

test('CSV export neutralises spreadsheet formulas', async ({ page }) => {
  await seed(page, { item: '=HYPERLINK("http://evil.example","click")' })
  await page.reload()
  await nav(page, 'Transactions')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV' }).click()])
  const text = await readFile(await file.path(), 'utf8')
  expect(text).not.toContain('"=HYPERLINK')
  expect(text).toContain(`"'=HYPERLINK`)
})

test('"how much did I save" reports savings only', async ({ page }) => {
  await seed(page, { item: 'Pot', amount: 40, kind: 'savings', category: 'Savings' })
  await page.reload()
  await page.getByPlaceholder(/How much did I spend/).fill('how much did I save this month')
  await page.getByRole('button', { name: 'Ask' }).click()
  await expect(page.locator('.ask-answer')).toContainText('saved ₹40 across 1')
})
