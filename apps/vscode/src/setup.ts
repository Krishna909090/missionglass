import { basename, join } from 'node:path';
import * as vscode from 'vscode';
import { kindsIn, planFor, SetupError, show, type Kind, type Plan } from './folder';
import type { ServerLink } from './link';
import type { Panel } from './panel';
import { connectedProject, obstacle, setUp, type Connected } from './steps';

const KIND_LABEL: Record<Kind, string> = {
  node: 'Node.js or TypeScript',
  python: 'Python',
  langgraph: 'Python with LangGraph or LangChain',
};
const KEEP_TEXT = 'Keep Message Text';
const METADATA_ONLY = 'Metadata Only';
const SET_UP = 'Set Up';

/** Connects the open folder to Missionglass, after showing what that changes. */
export class Setup {
  private running = false;
  private output: vscode.OutputChannel | null = null;

  constructor(
    private readonly link: ServerLink,
    private readonly panel: Panel,
    /** Waits until the local server can be asked. */
    private readonly ready: () => Promise<void>,
  ) {}

  dispose() {
    this.output?.dispose();
  }

  async start() {
    if (this.running) return;
    this.running = true;
    try {
      await this.ask();
    } catch (error) {
      if (!isAbort(error)) await this.explain(error);
    } finally {
      this.running = false;
    }
  }

  private async ask() {
    const folder = await chooseFolder({
      open: 'Open the folder with your agents first, then set it up.',
      trust:
        'Setting up installs a package and runs an example, so Missionglass only does it in a folder you trust.',
      which: 'Which folder are your agents in?',
    });
    if (!folder) return;
    const path = folder.uri.fsPath;
    const problem = await obstacle(path);
    if (problem) throw new SetupError(problem);
    if (isUnsaved(path))
      throw new SetupError('Save .env first. It has changes that would be lost.');
    const kind = await chooseKind(kindsIn(path));
    if (!kind) return;

    this.link.start();
    const [plan, connected] = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Missionglass: looking at the folder' },
      async () => {
        await this.ready();
        return Promise.all([
          planFor(path, kind, kind === 'node' ? undefined : await chosenPython(folder.uri)),
          connectedProject(path, this.host()),
        ]);
      },
    );
    const choice = await confirm(folder.name, path, plan, connected);
    if (!choice) return;

    const output = (this.output ??= vscode.window.createOutputChannel('Missionglass Setup'));
    const made = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Setting up Missionglass',
        cancellable: true,
      },
      (progress, token) => {
        const stop = new AbortController();
        token.onCancellationRequested(() => stop.abort());
        return setUp(
          path,
          plan,
          connected ?? {
            name: (folder.name || basename(path)).trim().slice(0, 80) || 'My agents',
            keepText: choice === KEEP_TEXT,
          },
          {
            ...this.host(),
            say: (message) => progress.report({ message }),
            log: (text) => output.append(text),
            signal: stop.signal,
          },
        );
      },
    );
    this.panel.show({ page: 'mission', ...made });
    void this.offerNext(join(path, plan.example.file), kind);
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

  private async offerNext(example: string, kind: Kind) {
    const open = 'Open the Example';
    const next =
      kind === 'langgraph'
        ? 'Add the same “connect” call to your own program, and it records every run.'
        : 'Add the same calls to your own agents to see them here.';
    const answer = await vscode.window.showInformationMessage(
      `Missionglass is set up, and this is the first mission. ${next}`,
      open,
    );
    if (answer === open)
      await vscode.window.showTextDocument(vscode.Uri.file(example), {
        viewColumn: vscode.ViewColumn.Beside,
      });
  }

  private async explain(error: unknown) {
    const details = this.output ? ['Show Output'] : [];
    const answer = await vscode.window.showErrorMessage(
      `Missionglass: ${error instanceof Error ? error.message : String(error)}`,
      ...details,
      'Set Up by Hand',
    );
    if (answer === 'Show Output') this.output?.show();
    else if (answer) await vscode.commands.executeCommand('missionglass.connect');
  }
}

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError';

const isUnsaved = (folder: string) =>
  vscode.workspace.textDocuments.some(
    ({ isDirty, uri }) => isDirty && uri.fsPath === join(folder, '.env'),
  );

/** The open folders, without those that are only shown, for example from GitHub. */
export const localFolders = () =>
  (vscode.workspace.workspaceFolders ?? []).filter(({ uri }) => uri.scheme === 'file');

/** @param say What to tell the person when no folder is open, it is not trusted, or there are several. */
export async function chooseFolder(say: {
  open: string;
  trust: string;
  which: string;
}): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = localFolders();
  if (!folders.length) {
    const open = 'Open Folder';
    const answer = await vscode.window.showInformationMessage(say.open, open);
    if (answer === open) await vscode.commands.executeCommand('vscode.openFolder');
    return;
  }
  if (!vscode.workspace.isTrusted) {
    const manage = 'Manage Trust';
    const answer = await vscode.window.showWarningMessage(say.trust, manage);
    if (answer === manage) await vscode.commands.executeCommand('workbench.trust.manage');
    return;
  }
  return folders.length === 1
    ? folders[0]
    : vscode.window.showWorkspaceFolderPick({ placeHolder: say.which });
}

async function chooseKind(found: Kind[]): Promise<Kind | undefined> {
  if (found.length === 1) return found[0];
  const kinds: Kind[] = found.length ? found : ['node', 'python', 'langgraph'];
  const items = kinds.map((kind) => ({ label: KIND_LABEL[kind], uses: kind }));
  const picked = await vscode.window.showQuickPick(items, {
    title: 'Set up Missionglass',
    placeHolder: 'What are your agents written with?',
  });
  return picked?.uses;
}

/** Shows everything that is about to change, and asks once. */
async function confirm(name: string, path: string, plan: Plan, connected: Connected | null) {
  const { file, exists } = plan.example;
  const steps = [
    ...plan.install.map((command) => `Run: ${show(command, path)}`),
    ...(plan.ignore.length ? [`Add ${plan.ignore.join(' and ')} to .gitignore`] : []),
    connected
      ? `Keep using the project “${connected.project.name}”`
      : 'Create a project, and save its address and key in .env',
    `${exists ? 'Run' : 'Create and run'} ${file}, which calls no model`,
  ];
  const detail = [
    steps.map((step) => `• ${step}`).join('\n'),
    ...(connected
      ? []
      : [
          'Should Missionglass keep the text of messages between your agents? It stays on this computer, ' +
            'unencrypted. Without it you see who spoke and when, but not what they said.',
        ]),
  ].join('\n\n');
  return vscode.window.showInformationMessage(
    `Set up Missionglass in “${name}”?`,
    { modal: true, detail },
    ...(connected ? [SET_UP] : [KEEP_TEXT, METADATA_ONLY]),
  );
}

interface PythonApi {
  environments?: {
    getActiveEnvironmentPath(resource?: vscode.Uri): { path: string };
    resolveEnvironment(environment: unknown): Promise<
      | {
          executable?: { uri?: vscode.Uri };
          environment?: { type?: string };
        }
      | undefined
    >;
  };
}

/** The environment that is chosen in the Python extension, unless it is the Python of the system. */
async function chosenPython(resource: vscode.Uri): Promise<string | undefined> {
  try {
    const extension = vscode.extensions.getExtension<PythonApi>('ms-python.python');
    const environments = (await extension?.activate())?.environments;
    const chosen = await environments?.resolveEnvironment(
      environments.getActiveEnvironmentPath(resource),
    );
    return chosen?.environment?.type ? chosen.executable?.uri?.fsPath : undefined;
  } catch {
    return undefined; // Another version of that extension. A folder's own environment is found without it.
  }
}
