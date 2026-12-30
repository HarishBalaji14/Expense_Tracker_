import { expect, test } from './fixtures'

test.use({ serviceWorkers: 'allow' })

test('is installable and never caches API data', async ({ page }) => {
  await page.goto('/')
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ display: 'standalone', start_url: '/' })
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).status()).toBe(200)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect(page.locator('.page-heading h1')).toBeVisible()
  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const key of await caches.keys()) urls.push(...(await (await caches.open(key)).keys()).map((request) => request.url))
    return urls
  })
  expect(cached.length).toBeGreaterThan(0)
  expect(cached.filter((url) => url.includes('/api/'))).toEqual([])
})
