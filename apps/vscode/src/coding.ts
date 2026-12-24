import { basename, join } from 'node:path';
import * as vscode from 'vscode';
import { SETTINGS_FILE } from '@missionglass/claude-code/settings';
import type { LiveMessage, Project } from '@missionglass/shared';
import {
  claudeConnection,
  claudeLastWorked,
  claudeNotIgnored,
  claudeObstacle,
  claudeProject,
  connectClaudeCode,
  disconnectClaudeCode,
  readyClaudeProject,
  refreshConnection,
} from './claude-code';
import { SetupError } from './folder';
import type { ServerLink } from './link';
import type { Panel } from './panel';
import { chooseFolder, localFolders } from './setup';
import { answerOf } from './steps';

const LOOK_EVERY_MS = 5_000;
/** A session that was used this recently counts as running. */
const RECENT_MS = 60_000;
const SHOW_ALL = 'Show Files and Commands';
const NAMES_ONLY = 'Names and Times Only';

/**
 * Shows the work of Claude Code in the open folder: notices when it runs, connects it when the person
 * wants that, and opens the tab when it begins a task.
 */
export class Coding {
  private running = false;
  private looking = false;
  private readonly offered = new Set<string>();
  private readonly seen = new Set<string>();
  /** The connections of the open folders when the page was last told about them. */
  private told = '';
  private readonly timer: NodeJS.Timeout;
  /** The offer is easy to miss, so the option also stays in the status bar. */
  private readonly item = vscode.window.createStatusBarItem(
    'missionglass.claudeCode',
    vscode.StatusBarAlignment.Left,
    -1,
  );

  constructor(
    private readonly link: ServerLink,
    private readonly panel: Panel,
    /** Waits until the local server can be asked. */
    private readonly ready: () => Promise<void>,
    /** Remembers what was said about a folder. */
    private readonly memory: vscode.Memento,
  ) {
    link.onMessage((text) => void this.follow(JSON.parse(text) as LiveMessage).catch(() => {}));
    link.onState(() => {
      if (link.state.phase !== 'ready' || !vscode.workspace.isTrusted) return;
      void this.refresh();
    });
    panel.onNewKey = (projectId, key) => this.passOn(projectId, key);
    this.item.name = 'Missionglass: Claude Code';
    this.item.command = 'missionglass.connectClaudeCode';
    this.timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    void this.look();
  }

  dispose() {
    clearInterval(this.timer);
    this.item.dispose();
  }

  // --- Connecting --------------------------------------------------------------------------------

  async start(chosen?: vscode.WorkspaceFolder) {
    if (this.running) return;
    this.running = true;
    try {
      const folder =
        chosen ??
        (await chooseFolder({
          open: 'Open the folder that Claude Code works in first, then connect it.',
          trust:
            'Connecting adds commands that Claude Code runs, so Missionglass only does it in a folder you trust.',
          which: 'Which folder does Claude Code work in?',
        }));
      if (folder) await this.connect(folder);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const byHand = 'Connect by Hand';
      const answer = await vscode.window.showErrorMessage(`Missionglass: ${reason}`, byHand);
      if (answer) await vscode.commands.executeCommand('missionglass.connect');
    } finally {
      this.running = false;
      void this.look();
    }
  }

  private async connect({ name, uri }: vscode.WorkspaceFolder) {
    const path = uri.fsPath;
    const problem = await claudeObstacle(path);
    if (problem) throw new SetupError(problem);
    const file = join(path, SETTINGS_FILE);
    if (vscode.workspace.textDocuments.some((doc) => doc.isDirty && doc.uri.fsPath === file))
      throw new SetupError(`Save ${SETTINGS_FILE} first. It has changes that would be lost.`);

    this.link.start();
    await this.ready();
    const connected = await claudeProject(path, this.host());
    if (connected) return this.manage(name, path, connected.project);

    const ignore = await claudeNotIgnored(path);
    const earlier = await this.earlierProject(path);
    const steps = [
      earlier
        ? `Go on with the project “${earlier.name}”, with a new key`
        : `Create a project for the work of Claude Code in “${name}”`,
      ...(ignore.length ? [`Add ${SETTINGS_FILE} to .gitignore`] : []),
      `Add commands to ${SETTINGS_FILE}, so that Claude Code reports each step to this computer`,
    ];
    const answer = await vscode.window.showInformationMessage(
      `Connect Claude Code in “${name}”?`,
      {
        modal: true,
        detail:
          `${steps.map((step) => `• ${step}`).join('\n')}\n\n` +
          'Should Missionglass keep your messages, the commands, and what Claude Code reads and changes? ' +
          'That includes parts of your code. It stays on this computer, unencrypted. Without it you only ' +
          'see which tools were used and when.',
      },
      SHOW_ALL,
      NAMES_ONLY,
    );
    if (!answer) return;
    const host = this.host();
    const { project, key } = await readyClaudeProject(
      {
        name: `${(name || basename(path)).trim().slice(0, 60)} (Claude Code)`,
        keepText: answer === SHOW_ALL,
        earlier,
      },
      host,
    );
    await this.memory.update(projectOf(path), project.id);
    // First, because a task that is under way shows up as soon as the folder is connected.
    this.panel.show({ page: 'overview', projectId: project.id });
    await connectClaudeCode(path, { endpoint: host.endpoint, key });
    void vscode.window.showInformationMessage(
      'Claude Code is connected. Give it a task in this folder, and Missionglass shows it live.',
    );
  }

  /** The project that this folder reported to before, for example until its key was replaced. */
  private async earlierProject(path: string): Promise<Project | null> {
    const id = this.memory.get<string>(projectOf(path));
    if (!id) return null;
    const projects = await answerOf<Project[]>(await this.host().request('GET', '/api/projects'));
    return projects.find((project) => project.id === id) ?? null;
  }

  /** When a person makes a new key, Claude Code needs it too. Its reports would be refused otherwise. */
  private async passOn(projectId: string, key: string) {
    for (const { uri, name } of localFolders()) {
      const path = uri.fsPath;
      const connection = await claudeConnection(path);
      if (!connection || this.memory.get(projectOf(path)) !== projectId) continue;
      await connectClaudeCode(path, { endpoint: connection.endpoint, key });
      void vscode.window.showInformationMessage(`Claude Code in “${name}” now uses the new key.`);
    }
    void this.look();
  }

  /** Once the server runs: a folder may need its address, or the commands of a newer version. */
  private async refresh() {
    const host = this.host();
    for (const { uri } of localFolders())
      await refreshConnection(uri.fsPath, host).catch(() => false);
    this.told = '';
    await this.look();
  }

  /** Tells the page where Claude Code reports to, so that it does not ask for what is already done. */
  private async tellPage(connections: { path: string; key: string }[]) {
    const now = JSON.stringify(connections);
    if (now === this.told || this.link.state.phase !== 'ready') return;
    const projectIds: string[] = [];
    for (const { path } of connections) {
      const known = await claudeProject(path, this.host());
      if (!known) continue;
      projectIds.push(known.project.id);
      await this.memory.update(projectOf(path), known.project.id);
    }
    this.told = now;
    this.panel.showClaudeCode(projectIds);
  }

  private async manage(name: string, path: string, project: { id: string; name: string }) {
    const show = 'Show Its Work';
    const disconnect = 'Disconnect';
    const answer = await vscode.window.showInformationMessage(
      `Claude Code is connected in “${name}”.`,
      {
        modal: true,
        detail:
          `Its work goes to the project “${project.name}”. Disconnecting takes the commands of ` +
          `Missionglass out of ${SETTINGS_FILE}. What was recorded stays.`,
      },
      show,
      disconnect,
    );
    if (answer === show) this.panel.show({ page: 'missions', projectId: project.id });
    if (answer !== disconnect) return;
    await disconnectClaudeCode(path);
    // Someone who has just disconnected does not want to be asked again.
    await this.memory.update(declined(path), true);
    void vscode.window.showInformationMessage('Claude Code is disconnected in this folder.');
  }

  private host() {
    const { state } = this.link;
    if (state.phase !== 'ready') throw new SetupError('The local server is not running.');
    return {
      endpoint: state.endpoint,
      request: (method: string, path: string, body?: unknown) =>
        this.link.request(method, path, body),
    };
  }

  // --- Noticing ----------------------------------------------------------------------------------

  /**
   * Looks whether Claude Code is connected, or works, in the open folder. The status bar shows it, and
   * a message offers to connect it once in a window at most.
   */
  private async look() {
    if (this.looking || !vscode.workspace.isTrusted) return;
    this.looking = true;
    try {
      const folders = await Promise.all(
        localFolders().map(async (folder) => {
          const path = folder.uri.fsPath;
          const key = (await claudeConnection(path))?.key;
          const quiet =
            key !== undefined || !setting('detectClaudeCode') || this.memory.get(declined(path));
          return { folder, path, key, worked: quiet ? 0 : await claudeLastWorked(path) };
        }),
      );
      this.showItem(
        folders.some(({ worked }) => worked > 0),
        folders.some(({ key }) => key !== undefined),
      );
      for (const { folder, path, worked } of folders) {
        if (this.running || this.offered.has(path) || Date.now() - worked > RECENT_MS) continue;
        this.offered.add(path);
        void this.offer(folder);
      }
      await this.tellPage(folders.flatMap(({ path, key }) => (key ? [{ path, key }] : [])));
    } catch {
      // Whatever is wrong with the folder is said when the person connects it.
    } finally {
      this.looking = false;
    }
  }

  private showItem(canConnect: boolean, connected: boolean) {
    if (!canConnect && !connected) return this.item.hide();
    this.item.text = canConnect ? '$(hubot) Connect Claude Code' : '$(hubot) Claude Code';
    this.item.tooltip = canConnect
      ? 'See the steps, helpers and problems of Claude Code in this folder'
      : 'Claude Code is connected in this folder. Click to see its work or to disconnect it.';
    this.item.show();
  }

  private async offer(folder: vscode.WorkspaceFolder) {
    const connect = 'Connect Claude Code';
    const never = 'Not in This Folder';
    const answer = await vscode.window.showInformationMessage(
      `Claude Code is working in “${folder.name}”. Do you want to see its steps, helpers and problems live?`,
      connect,
      never,
    );
    if (answer === connect) await this.start(folder);
    if (answer !== never) return;
    await this.memory.update(declined(folder.uri.fsPath), true);
    void this.look();
  }

  /** Shows a task that Claude Code has just begun in the open folder. */
  private async follow(message: LiveMessage) {
    if (message.type !== 'mission' || message.mission.status !== 'running') return;
    const { id, projectId, startedAt } = message.mission;
    const key = `${projectId}/${id}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (Date.now() - Date.parse(startedAt) > RECENT_MS || !setting('openForClaudeCode')) return;
    for (const { uri } of localFolders()) {
      const connected = await claudeProject(uri.fsPath, this.host());
      if (connected?.project.id === projectId)
        return this.panel.follow({ page: 'mission', projectId, missionId: id });
    }
  }
}

const declined = (path: string) => `claude-code.declined:${path}`;
const projectOf = (path: string) => `claude-code.project:${path}`;
const setting = (name: string) =>
  vscode.workspace.getConfiguration('missionglass').get<boolean>(name, true);
