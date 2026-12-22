import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './scripts/make-fixtures.mjs', // regenerates fixtures/ before every run
  // BASE_URL=http://localhost:4173 tests a production build served by `npm run preview` instead of the dev server.
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:5173' },
  // Timing runs (e2e/perf.spec.ts) only with PERF=1: npm run perf
  grepInvert: process.env.PERF ? undefined : /@perf/,
  grep: process.env.PERF ? /@perf/ : undefined,
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: process.env.BASE_URL ? undefined : { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: true },
})
