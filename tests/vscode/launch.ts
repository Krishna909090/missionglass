import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, test as base, type FrameLocator, type Page } from '@playwright/test';

/** The VS Code to test in. Set MISSIONGLASS_VSCODE to use another one. */
const executable =
  process.env.MISSIONGLASS_VSCODE ??
  (process.platform === 'darwin'
    ? '/Applications/Visual Studio Code.app/Contents/MacOS/Code'
    : '/usr/share/code/code');

/** Set to a .vsix file to test that instead of the source build. */
const packaged = process.env.MISSIONGLASS_VSIX;

const commandLine =
  process.platform === 'darwin'
    ? resolve(executable, '../../Resources/app/bin/code')
    : resolve(executable, '../bin/code');

export interface Editor {
  page: Page;
  /** The Missionglass tab. */
  tab: FrameLocator;
  /** The folder that is open. */
  work: string;
  dataFolder: string;
  /** Where Claude Code would keep its sessions. Nothing of the person's own is looked at. */
  claudeFolder: string;
  port: number;
  command(title: string): Promise<void>;
  resize(width: number, height: number): Promise<void>;
}

/** Every test gets a VS Code of its own, with an empty profile and no other extensions. */
export const test = base.extend<{
  editor: Editor;
  settings: Record<string, unknown>;
  trusted: boolean;
}>({
  settings: [{}, { option: true }],
  /** Whether VS Code trusts the open folder. */
  trusted: [true, { option: true }],
  editor: async ({ settings, trusted }, use, info) => {
    test.skip(!existsSync(executable), 'VS Code is not installed here');
    // Short, because VS Code makes a socket in it and the system limits the length of its path.
    const root = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'mg-'));
    const dataFolder = join(root, 'data');
    const port = 48_500 + info.parallelIndex * 20;
    mkdirSync(join(root, 'user', 'User'), { recursive: true });
    mkdirSync(join(root, 'work'));
    writeFileSync(
      join(root, 'user', 'User', 'settings.json'),
      JSON.stringify({
        'missionglass.dataFolder': dataFolder,
        'missionglass.port': port,
        'chat.disableAIFeatures': true,
        'extensions.ignoreRecommendations': true,
        'security.workspace.trust.enabled': !trusted,
        'security.workspace.trust.startupPrompt': 'never',
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        'window.commandCenter': false,
        // The dialogs of the system cannot be tested.
        'window.dialogStyle': 'custom',
        'workbench.startupEditor': 'none',
        ...settings,
      }),
    );
    // Started from a terminal in VS Code, the new one must not think that it belongs to the old.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(VSCODE_|ELECTRON_)/.test(key)),
    ) as Record<string, string>;
    env.CLAUDE_CONFIG_DIR = join(root, 'claude');
    const folders = [
      `--user-data-dir=${join(root, 'user')}`,
      `--extensions-dir=${join(root, 'extensions')}`,
    ];
    if (packaged)
      execFileSync(commandLine, [...folders, '--install-extension', resolve(packaged)], { env });
    const app = await _electron.launch({
      executablePath: executable,
      env,
      args: [
        join(root, 'work'),
        ...folders,
        ...(packaged ? [] : [`--extensionDevelopmentPath=${resolve('apps/vscode')}`]),
        '--skip-welcome',
        '--skip-release-notes',
        ...(trusted ? ['--disable-workspace-trust'] : []),
        '--use-inmemory-secretstorage',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
    });
    const page = await app.firstWindow();
    // What the person at this Mac clicks and types goes to their own windows, as in the tests of the app.
    if (process.platform === 'darwin')
      await app.evaluate(({ app: electron, BrowserWindow }) => {
        const keepApart = (window: Electron.BrowserWindow) => {
          window.setIgnoreMouseEvents(true);
          window.setFocusable(false);
        };
        BrowserWindow.getAllWindows().forEach(keepApart);
        electron.on('browser-window-created', (_, window) => keepApart(window));
      });
    await page.locator('.monaco-workbench').waitFor();
    await use({
      page,
      tab: page.frameLocator('iframe.webview.ready').frameLocator('iframe#active-frame'),
      work: join(root, 'work'),
      dataFolder,
      claudeFolder: env.CLAUDE_CONFIG_DIR,
      port,
      resize: (width, height) =>
        app.evaluate(
          ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setSize(...size),
          [width, height] as [number, number],
        ),
      async command(title) {
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'F1');
        await page.locator('.quick-input-widget input').first().fill(`>${title}`);
        // The list takes a moment to follow the text, so the row is chosen by its name.
        await page.locator('.quick-input-list').getByText(title, { exact: true }).first().click();
      },
    });
    await app.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },
});
export { expect } from '@playwright/test';
