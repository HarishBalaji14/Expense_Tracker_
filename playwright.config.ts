import { defineConfig, devices } from '@playwright/test'

const port = 8799
// Locally use installed Chrome (no browser download needed); CI uses bundled Chromium.
const channel = process.env.CI ? undefined : 'chrome'

export default defineConfig({
  testDir: 'tests/e2e',
  // One database and one server, so tests run one at a time.
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 45_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  globalTeardown: './tests/e2e/teardown.mjs',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    // Checks read the settled page; motion.spec.ts turns animation back on.
    contextOptions: { reducedMotion: 'reduce' },
    channel,
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node tests/e2e/serve.mjs',
    url: `http://127.0.0.1:${port}/api/health`,
    env: { PORT: String(port) },
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'desktop', testMatch: /.*\.spec\.ts/, dependencies: ['setup'], use: { ...devices['Desktop Chrome'], channel, storageState: 'test-results/.auth/owner.json' } },
    { name: 'mobile', testMatch: /responsive\.spec\.ts/, dependencies: ['setup'], use: { ...devices['Pixel 7'], channel, storageState: 'test-results/.auth/owner.json' } },
  ],
})
