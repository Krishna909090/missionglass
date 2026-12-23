import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  protocol,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import { CHANNELS } from './bridge';
import { BackendSupervisor } from './supervisor';

const APP_ORIGIN = 'app://missionglass';
/** Only honoured in a source checkout. An installed app always loads its own files. */
const devUrl = app.isPackaged ? undefined : process.env.MISSIONGLASS_DEV_URL;
const uiOrigin = devUrl ? new URL(devUrl).origin : APP_ORIGIN;
const rendererRoot = join(__dirname, 'renderer');

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  // React Flow and the timeline position elements with inline styles.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  'connect-src http://127.0.0.1:* ws://127.0.0.1:*',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/** What the app was called before. Its data is taken over at the first start. */
const FORMER_NAME = 'AgentRadar';
const formerData = app.commandLine.hasSwitch('user-data-dir')
  ? null
  : join(app.getPath('appData'), app.isPackaged ? FORMER_NAME : `${FORMER_NAME} Dev`, 'data');

// Work on the source must not touch the data of an installed Missionglass.
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', `${app.getPath('userData')} Dev`);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(run);

const numberSwitch = (name: string, fallback: number) =>
  Number(app.commandLine.getSwitchValue(name)) || fallback;

function serveUi() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const path = normalize(join(rendererRoot, url.pathname === '/' ? 'index.html' : url.pathname));
    if (url.host !== 'missionglass' || !path.startsWith(rendererRoot + sep))
      return new Response('Not found', { status: 404 });
    try {
      return new Response(new Uint8Array(await readFile(path)), {
        headers: {
          'Content-Type': MIME[extname(path)] ?? 'application/octet-stream',
          'Content-Security-Policy': CSP,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

/** The app promises not to talk to the internet, so the window is not able to. */
function blockOutboundTraffic() {
  const local = new Set(['127.0.0.1', 'localhost']);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    const network = ['http:', 'https:', 'ws:', 'wss:', 'ftp:'].includes(url.protocol);
    callback({ cancel: network && !local.has(url.hostname) });
  });
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(permission === 'clipboard-sanitized-write'),
  );
}

/** Installing needs a path that stays put, which the inside of an app bundle does not promise. */
function publishSdks(): { sdkPackage: string | null; pythonPackage: string | null } {
  const [node, python] = app.isPackaged
    ? [join(process.resourcesPath, 'sdk'), join(process.resourcesPath, 'sdk-python')]
    : [
        join(__dirname, '../../../packages/sdk-node/dist-pack'),
        join(__dirname, '../../../packages/sdk-python'),
      ];
  const target = join(app.getPath('userData'), 'sdk');
  mkdirSync(target, { recursive: true });

  const file = existsSync(node) && readdirSync(node).find((name) => name.endsWith('.tgz'));
  if (file) copyFileSync(join(node, file), join(target, file));

  // pip installs from a folder. Files of an older version must not stay behind in it.
  const folder = join(target, 'missionglass-python');
  const hasPython = existsSync(join(python, 'pyproject.toml'));
  if (hasPython) {
    rmSync(folder, { recursive: true, force: true });
    for (const name of ['pyproject.toml', 'README.md', 'LICENSE', 'NOTICE', 'src'])
      cpSync(join(python, name), join(folder, name), {
        recursive: true,
        filter: (path) => !path.endsWith('__pycache__'),
      });
  }
  return { sdkPackage: file ? join(target, file) : null, pythonPackage: hasPython ? folder : null };
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: '#12161a',
    ...(process.platform === 'darwin' && {
      titleBarStyle: 'hiddenInset' as const,
      trafficLightPosition: { x: 18, y: 18 },
    }),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      // Chromium downloads dictionaries from the internet on Windows and Linux.
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    if (!event.url.startsWith(`${uiOrigin}/`)) event.preventDefault();
  });
  void window.loadURL(devUrl ?? `${APP_ORIGIN}/`);
}

function run() {
  serveUi();
  blockOutboundTraffic();
  if (process.platform !== 'darwin' && app.isPackaged) Menu.setApplicationMenu(null);

  const dataFolder = join(app.getPath('userData'), 'data');
  const backend = new BackendSupervisor(
    join(__dirname, 'backend.cjs'),
    {
      databasePath: join(dataFolder, 'missionglass.db'),
      formerDatabasePath: formerData && join(formerData, 'agentradar.db'),
      port: numberSwitch('missionglass-port', 47318),
      demoSpeed: numberSwitch('missionglass-demo-speed', 1),
      allowedOrigins: [uiOrigin],
      version: app.getVersion(),
      ...publishSdks(),
    },
    (state) => {
      for (const window of BrowserWindow.getAllWindows())
        window.webContents.send(CHANNELS.changed, state);
    },
  );

  const handle = <T>(channel: string, action: () => T) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent) => {
      const url = event.senderFrame?.url ?? '';
      if (!url.startsWith(`${uiOrigin}/`)) throw new Error('Unknown sender');
      return action();
    });
  handle(CHANNELS.get, () => backend.state);
  handle(CHANNELS.restart, () => backend.restart());
  handle(CHANNELS.showData, () => shell.openPath(dataFolder).then(() => undefined));

  backend.start();
  createWindow();

  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on('window-all-closed', () => {
    // On macOS the app stays in the Dock and keeps receiving events, as Mac apps do.
    if (process.platform !== 'darwin') app.quit();
  });
  let stopped = false;
  app.on('before-quit', (event) => {
    if (stopped) return;
    event.preventDefault();
    void backend.stop().finally(() => {
      stopped = true;
      app.quit();
    });
  });
}
