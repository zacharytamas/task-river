import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4791'

export default defineConfig({
  testMatch: '**/*.browser.ts',
  outputDir: 'output/playwright',
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  use: { baseURL, viewport: { width: 360, height: 740 } },
  webServer: {
    command: 'bun run start',
    env: { PORT: '4791', TASK_RIVER_STORE: 'browser-test' },
    url: baseURL,
  },
})
