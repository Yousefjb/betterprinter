import { defineConfig } from '@playwright/test'

// Every test starts its own app with its own folder, so they can run side by side.
export default defineConfig({ testDir: 'e2e', fullyParallel: true, workers: 4, timeout: 20_000, expect: { timeout: 6_000 }, reporter: 'line' })
