import { defineConfig } from '@playwright/test'

// GitHub's computers are much slower than a desk computer, and starting the app there takes a while.
const ci = Boolean(process.env.CI)

// Every test starts its own app with its own folder, so they can run side by side.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: ci ? 2 : 4,
  retries: ci ? 1 : 0,
  timeout: ci ? 120_000 : 20_000,
  expect: { timeout: ci ? 30_000 : 4_000 },
  use: { actionTimeout: ci ? 30_000 : 4_000 },
  reporter: ci ? 'list' : 'line'
})
