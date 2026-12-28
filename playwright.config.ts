import { defineConfig } from '@playwright/test'

// Every test starts its own app with its own folder, so they can run side by side.
export default defineConfig({ testDir: 'e2e', fullyParallel: true, workers: 4, timeout: 20_000, expect: { timeout: 4_000 }, use: { actionTimeout: 4_000 }, reporter: 'line' })
