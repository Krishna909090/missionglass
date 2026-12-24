import { defineConfig } from '@playwright/test';

// Tests the built extension in the VS Code that is installed on this computer. `pnpm test:vscode`
// builds it first.
export default defineConfig({
  testDir: 'tests/vscode',
  outputDir: 'test-results/vscode',
  workers: 2,
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
});
