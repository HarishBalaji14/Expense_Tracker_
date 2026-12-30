import { test as setup, expect } from '@playwright/test'
import { OWNER_EMAIL, OWNER_PASSWORD } from '../helpers/db.mjs'

setup('sign in once', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Owner email').fill(OWNER_EMAIL)
  await page.getByLabel('Password').fill(OWNER_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your money, in focus' })).toBeVisible()
  await page.context().storageState({ path: 'test-results/.auth/owner.json' })
})
