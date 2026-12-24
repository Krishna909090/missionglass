import { createWriteStream } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import * as vscode from 'vscode';
import type { BackendState, Target } from '../../desktop/electron/bridge';
import type { ServerLink } from './link';
import type { FromPage, ToPage } from './messages';

const METHODS = new Set(['GET', 'POST', 'PATCH', 'DELETE']);

/** The Missionglass tab: the same user interface as the desktop app. A window has at most one. */
export class Panel {
  static readonly type = 'missionglass';
  static readonly options: vscode.WebviewPanelOptions = {
    // A hidden tab keeps its place in a replay, and a new project key that is shown only once.
    retainContextWhenHidden: true,
  };
  private panel: vscode.WebviewPanel | null = null;
  private ready = false;
  private target: Target | null = null;
  /** Whether the page has asked for live messages since they last ended. */
  private following = false;
  /** Whether the person has closed the tab in this window. */
  private closed = false;
  private claudeCode: string[] = [];
  /** Told when the person has made a new key for a project in the tab. */
  onNewKey: (projectId: string, key: string) => Promise<void> = async () => {};

  constructor(
    private readonly extension: vscode.Uri,
    private readonly link: ServerLink,
    private readonly dataFolder: string,
  ) {
    link.onState(() => {
      this.post({ type: 'state', state: this.state() });
      if (link.state.phase !== 'ready' && this.following) {
        this.following = false;
        this.post({ type: 'closed' });
      }
    });
    link.onMessage((text) => this.following && this.post({ type: 'message', text }));
  }

  show(target?: Target) {
    this.closed = false;
    if (this.panel) this.panel.reveal();
    else
      this.adopt(
        vscode.window.createWebviewPanel(
          Panel.type,
          'Missionglass',
          vscode.ViewColumn.Active,
          Panel.options,
        ),
      );
    if (target) this.open(target);
  }

  /**
   * Shows something that has just begun, next to what the person is doing. It takes neither the cursor
   * nor the place of another tab, and does not bring back a tab that the person has closed.
   */
  follow(target: Target) {
    if (!this.panel) {
      if (this.closed) return;
      this.adopt(
        vscode.window.createWebviewPanel(
          Panel.type,
          'Missionglass',
          { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
          Panel.options,
        ),
      );
    }
    this.open({ ...target, follow: true });
  }

  /** Tells the page which projects Claude Code reports to from the open folders. */
  showClaudeCode(projectIds: string[]) {
    this.claudeCode = projectIds;
    this.post({ type: 'claudeCode', projectIds });
  }

  private open(target: Target) {
    if (this.ready) this.post({ type: 'open', target });
    else this.target = target;
  }

  /** Takes over a new tab, or one that VS Code brought back after a reload. */
  adopt(panel: vscode.WebviewPanel) {
    this.panel?.dispose();
    this.panel = panel;
    this.ready = false;
    this.following = false;
    const { webview } = panel;
    const files = vscode.Uri.joinPath(this.extension, 'dist', 'webview');
    webview.options = { enableScripts: true, localResourceRoots: [files] };
    panel.iconPath = vscode.Uri.joinPath(this.extension, 'media', 'tab.svg');
    panel.onDidDispose(() => {
      if (this.panel !== panel) return;
      this.panel = null;
      this.closed = true;
      this.ready = false;
      this.following = false;
    });
    webview.onDidReceiveMessage((message: FromPage) => void this.receive(message));
    const file = (name: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(files, name)).toString();
    webview.html = page(webview.cspSource, file('main.js'), file('main.css'));
  }

  private post(message: ToPage) {
    void this.panel?.webview.postMessage(message);
  }

  private state(): BackendState {
    const { state } = this.link;
    // The page never gets the real token. It does not need one, because it cannot call the server.
    return state.phase === 'ready' ? { ...state, token: '' } : state;
  }

  private async receive(message: FromPage) {
    switch (message.type) {
      case 'hello':
        this.ready = true;
        this.post({ type: 'state', state: this.state() });
        this.post({ type: 'claudeCode', projectIds: this.claudeCode });
        if (this.target) this.post({ type: 'open', target: this.target });
        this.target = null;
        return;
      case 'live':
        this.following = true;
        // The window has been connected since before the page asked, so the page is told now.
        if (this.link.state.phase === 'ready')
          this.post({ type: 'message', text: JSON.stringify({ type: 'ready' }) });
        return;
      case 'restart':
        return this.link.start();
      case 'setUp':
        return void vscode.commands.executeCommand('missionglass.setup');
      case 'connectClaudeCode':
        return void vscode.commands.executeCommand('missionglass.connectClaudeCode');
      case 'showData':
        return this.showData();
      case 'request':
      case 'save':
        try {
          await (message.type === 'save' ? this.save(message) : this.pass(message));
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          this.post({ type: 'problem', id: message.id, reason });
        }
    }
  }

  private async pass({ id, method, path, body }: FromPage & { type: 'request' }) {
    if (!METHODS.has(method)) throw new Error('Unknown method');
    const address = apiPath(path);
    const response = await this.link.request(method, address, body);
    const text = await response.text();
    const [, projectId] = /^\/api\/projects\/([^/]+)\/key$/.exec(address) ?? [];
    if (projectId && method === 'POST' && response.ok)
      await this.onNewKey(
        decodeURIComponent(projectId),
        (JSON.parse(text) as { key: string }).key,
      ).catch(() => {});
    this.post({ type: 'answer', id, status: response.status, text });
  }

  private async save({ id, path, filename }: FromPage & { type: 'save' }) {
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(join(homedir(), filename)),
      title: 'Export project',
    });
    if (target) {
      const response = await this.link.request('GET', apiPath(path));
      if (!response.ok || !response.body)
        throw new Error(`The local server answered with ${response.status}.`);
      // In pieces, so that a large project does not have to fit in memory.
      await pipeline(
        Readable.fromWeb(response.body as ReadableStream),
        createWriteStream(target.fsPath, { mode: 0o600 }),
      );
    }
    this.post({ type: 'answer', id, status: 200, text: '' });
  }

  private async showData() {
    if (vscode.env.remoteName)
      await vscode.window.showInformationMessage(
        `The data is on ${vscode.env.remoteName}, in ${this.dataFolder}`,
      );
    else await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(this.dataFolder));
  }
}

/** The page may only use the API of the user interface, whatever it asks for. */
function apiPath(path: string): string {
  const url = new URL(path, 'http://127.0.0.1');
  if (url.host !== '127.0.0.1' || !url.pathname.startsWith('/api/'))
    throw new Error('Unknown address');
  return url.pathname + url.search;
}

function page(source: string, script: string, style: string): string {
  const policy = [
    "default-src 'none'",
    `script-src ${source}`,
    // React Flow and the timeline position elements with inline styles.
    `style-src ${source} 'unsafe-inline'`,
    `img-src ${source} data:`,
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Missionglass</title>
    <link rel="stylesheet" href="${style}" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="${script}"></script>
  </body>
</html>`;
}
