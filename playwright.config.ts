import { defineConfig } from '@playwright/test';

// The tests start the built app, so run `pnpm build` first. `pnpm test:e2e` does both.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // Each worker runs a whole desktop app, and CI machines are small.
  workers: process.env.CI ? 2 : 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
});
