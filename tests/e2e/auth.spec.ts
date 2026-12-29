import { OWNER_EMAIL, OWNER_PASSWORD } from '../helpers/db.mjs'
import { expect, test } from './fixtures'

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('wrong password is refused, right password works, sign out ends the session', async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('Owner email').fill(OWNER_EMAIL)
    await page.getByLabel('Password').fill('wrong-password')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByText('Email or password is incorrect.')).toBeVisible()

    await page.getByLabel('Password').fill(OWNER_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
    expect(await page.evaluate(() => document.cookie + JSON.stringify(localStorage))).not.toContain('paisa_session')

    await page.reload()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible()
  })
})
