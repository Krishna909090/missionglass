import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import * as vscode from 'vscode';
import type { Target } from '../../desktop/electron/bridge';
import { Coding } from './coding';
import { DATABASE } from './database';
import { ServerLink } from './link';
import { Model } from './model';
import { Panel } from './panel';
import { appDataFolders } from './record';
import { Setup } from './setup';
import { AlertTree, MissionTree, SHOW, statusBar } from './views';

/** Set by build.mjs. */
declare const BUILD: number;

export async function activate(context: vscode.ExtensionContext) {
  const settings = vscode.workspace.getConfiguration('missionglass');
  const chosen = settings.get('dataFolder', '').trim();
  if (chosen && !isAbsolute(chosen))
    void vscode.window.showWarningMessage(
      'Missionglass: the data folder in the settings is not a full path, so the usual one is used.',
    );
  const folders = appDataFolders();
  const separate = isAbsolute(chosen);
  const dataFolder = separate ? chosen : folders.data;

  await mkdir(context.logUri.fsPath, { recursive: true });
  const link = new ServerLink({
    backend: context.asAbsolutePath(join('dist', 'backend.cjs')),
    logFile: join(context.logUri.fsPath, 'server.log'),
    dataFolder,
    formerDatabasePath: separate ? null : folders.former,
    port: settings.get('port', 47318),
    version: String((context.extension.packageJSON as { version: string }).version),
    build: BUILD,
    idleMs: 10_000,
    demoSpeed: 1,
  });
  const model = new Model(link);
  const panel = new Panel(context.extensionUri, link, dataFolder);
  const setup = new Setup(link, panel, () => started(link));
  const coding = new Coding(link, panel, () => started(link), context.workspaceState);

  const missions = vscode.window.createTreeView('missionglass.missions', {
    treeDataProvider: new MissionTree(model),
  });
  const alerts = vscode.window.createTreeView('missionglass.alerts', {
    treeDataProvider: new AlertTree(model),
  });
  const setState = () =>
    void vscode.commands.executeCommand('setContext', 'missionglass.state', link.state.phase);
  link.onState(setState);
  model.onChange(() => {
    const count = model.alerts.length;
    alerts.badge = count ? { value: count, tooltip: `${count} open alerts` } : undefined;
  });

  const open = (target?: Target) => {
    link.start();
    panel.show(target);
  };
  const demo = async () => {
    link.start();
    await vscode.window.withProgress(
      { location: { viewId: 'missionglass.missions' } },
      async () => {
        await started(link);
        const response = await link.request('POST', '/api/demo');
        if (!response.ok) throw new Error(`The local server answered with ${response.status}.`);
        const { projectId, missionId } = (await response.json()) as Record<string, string>;
        panel.show({ page: 'mission', projectId: projectId!, missionId: missionId! });
      },
    );
  };

  context.subscriptions.push(
    link,
    model,
    missions,
    alerts,
    setup,
    coding,
    statusBar(model, () => (link.state.phase === 'ready' ? link.state.endpoint : null)),
    vscode.commands.registerCommand('missionglass.open', () => open()),
    vscode.commands.registerCommand('missionglass.setup', () => setup.start()),
    vscode.commands.registerCommand('missionglass.connectClaudeCode', () => coding.start()),
    vscode.commands.registerCommand('missionglass.connect', () => open({ page: 'connect' })),
    vscode.commands.registerCommand('missionglass.demo', demo),
    vscode.commands.registerCommand(SHOW, (target: Target) => open(target)),
    vscode.window.registerWebviewPanelSerializer(Panel.type, {
      async deserializeWebviewPanel(restored) {
        link.start();
        panel.adopt(restored);
      },
    }),
    ...[missions, alerts].map((view) =>
      view.onDidChangeVisibility(({ visible }) => visible && link.start()),
    ),
  );

  // Until someone uses Missionglass, installing it starts nothing and creates no files.
  const used = existsSync(join(dataFolder, DATABASE));
  if (missions.visible || alerts.visible || (used && settings.get('startWithVSCode', true)))
    link.start();
}

function started(link: ServerLink): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (link.state.phase === 'ready') resolve();
      else if (link.state.phase === 'failed') reject(new Error(link.state.reason));
      else return;
      stop();
    };
    const stop = link.onState(check);
    check();
  });
}
