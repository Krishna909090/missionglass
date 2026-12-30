import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, test as base, type ElectronApplication, type Page } from '@playwright/test';

/** Set to an installed or packaged executable to test that instead of the source build. */
const packaged = process.env.MISSIONGLASS_APP;

export interface Desktop {
  app: ElectronApplication;
  page: Page;
  /** Quits and opens the app again with the same data. */
  reopen(): Promise<Page>;
}

/** Set to a size such as "1024x700" to run the tests in a window of that size, as on a small screen. */
const windowSize = process.env.MISSIONGLASS_TEST_WINDOW?.split('x').map(Number);
const resize = async (app: ElectronApplication) => {
  if (!windowSize) return;
  await app.firstWindow();
  await app.evaluate(
    ({ BrowserWindow }, [width, height]) =>
      BrowserWindow.getAllWindows()[0]?.setSize(width!, height!),
    windowSize,
  );
};

/**
 * The windows open on the screen of whoever runs the tests. On a Mac, what that person clicks and types
 * goes to their own windows and not into a test. Playwright does not use the real mouse and keyboard.
 */
const keepApart = async (app: ElectronApplication) => {
  if (process.platform !== 'darwin') return;
  await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.setIgnoreMouseEvents(true);
      window.setFocusable(false);
      window.blur();
    }
  });
};

/** Every test gets its own app with an empty data folder and its own port. */
export const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({}, use, info) => {
    const userData = mkdtempSync(join(tmpdir(), 'missionglass-e2e-'));
    const launch = () =>
      _electron.launch({
        ...(packaged && { executablePath: resolve(packaged) }),
        args: [
          ...(packaged ? [] : [resolve('apps/desktop')]),
          `--user-data-dir=${userData}`,
          `--missionglass-port=${48_100 + info.parallelIndex * 20}`,
          '--missionglass-demo-speed=6',
          // Several windows open at once and cover each other. Chromium would pause the covered
          // ones, and then nothing that waits for an animation to end would ever finish.
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-background-timer-throttling',
        ],
      });
    const app = await launch();
    await keepApart(app);
    await resize(app);
    const desktop: Desktop = {
      app,
      page: await app.firstWindow(),
      async reopen() {
        await desktop.app.close();
        desktop.app = await launch();
        await keepApart(desktop.app);
        await resize(desktop.app);
        desktop.page = await desktop.app.firstWindow();
        return desktop.page;
      },
    };
    await use(desktop);
    await desktop.app.close();
    // Windows releases file locks a moment after the process ends.
    rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },
});
export { expect } from '@playwright/test';
