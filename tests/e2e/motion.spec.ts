import { expect, ledger, nav, seed, test } from './fixtures'

test.use({ contextOptions: { reducedMotion: 'no-preference' }, hasTouch: true, viewport: { width: 390, height: 844 } })

test('figures roll to the exact value and pages can be moved through quickly', async ({ page }) => {
  await page.goto('/')
  await seed(page, { amount: 1234 })
  await page.reload()
  await expect(page.locator('.metric-card', { hasText: 'Spent' }).locator('.metric-value')).toHaveText('₹1,234')
  for (const name of ['Settings', 'Analysis', 'Transactions', 'Overview', 'Transactions']) await nav(page, name)
  await expect(ledger(page)).toHaveCount(1)
})

test('swiping an entry left asks before deleting it; a short swipe does nothing', async ({ page }) => {
  await page.goto('/')
  await seed(page, { item: 'Tea' })
  await page.reload()
  await nav(page, 'Transactions')
  const questions: string[] = []
  let accept = false
  page.on('dialog', (dialog) => { questions.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()) })
  const swipe = (distance: number) => ledger(page).first().evaluate((row, dx) => {
    const at = (type: string, x: number) => row.querySelector('strong')!.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', clientX: x, clientY: 100 }))
    at('pointerdown', 300); at('pointermove', 300 + dx / 2); at('pointermove', 300 + dx); at('pointerup', 300 + dx)
  }, distance)

  await swipe(-40)
  expect(questions).toHaveLength(0)
  await swipe(-160)
  await expect.poll(() => questions.length).toBe(1)
  await expect(ledger(page)).toHaveCount(1)
  accept = true
  await swipe(-160)
  await expect(ledger(page)).toHaveCount(0)
})

test('the title moves into the top bar on scroll, and the active tab returns to the top', async ({ page }) => {
  await page.goto('/')
  const title = page.locator('.breadcrumb .title-short')
  await expect(title).toHaveCSS('opacity', '0')
  await page.mouse.wheel(0, 700)
  await expect(title).toHaveCSS('opacity', '1')
  await nav(page, 'Overview')
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
})
