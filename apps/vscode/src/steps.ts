import { spawn, type ChildProcess } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MissionSummary, Project } from '@missionglass/shared';
import { EXAMPLES } from './examples';
import {
  isTracked,
  readSettings,
  SetupError,
  show,
  withIgnored,
  withSettings,
  type Command,
  type Plan,
} from './folder';

/** What the steps need from the window that runs them. */
export interface Host {
  /** The address that agents send events to. */
  endpoint: string;
  request(method: string, path: string, body?: unknown): Promise<Response>;
  /** Says what is happening, in a few words. */
  say(step: string): void;
  /** Everything the commands print. */
  log(text: string): void;
  signal: AbortSignal;
}
export interface Connected {
  project: Project;
  key: string;
}

/** The text of a file, or nothing if it does not exist. */
export const textOf = (path: string) =>
  readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });

export async function answerOf<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(`The local server answered with ${response.status}.`);
  return (await response.json()) as T;
}

/** The project that the folder's .env file already belongs to, if its key still works. */
export async function connectedProject(
  folder: string,
  { endpoint, request }: Pick<Host, 'endpoint' | 'request'>,
): Promise<Connected | null> {
  const { MISSIONGLASS_PROJECT_ID: id, MISSIONGLASS_API_KEY: key } = readSettings(
    await textOf(join(folder, '.env')),
  );
  if (!id || !key) return null;
  const projects = await answerOf<Project[]>(await request('GET', '/api/projects'));
  const project = projects.find((candidate) => candidate.id === id);
  if (!project) return null;
  const { ok } = await fetch(`${endpoint}/v1/ping`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  return ok ? { project, key } : null;
}

/**
 * Installs the package, stores the settings and runs the example. Installing comes first, because it is
 * the most likely to fail and nothing of Missionglass is in the folder by then.
 */
export async function setUp(
  folder: string,
  plan: Plan,
  project: Connected | { name: string; keepText: boolean },
  host: Host,
): Promise<{ projectId: string; missionId: string }> {
  for (const command of plan.install) {
    host.say(show(command, folder));
    await runIn(folder, command, host);
  }

  host.say('Saving the project settings');
  const { project: mine, key } =
    'key' in project
      ? project
      : await answerOf<Connected>(
          await host.request('POST', '/api/projects', {
            name: project.name,
            captureMessageContent: project.keepText,
          }),
        );
  // Before the key is there, so that no commit can catch it.
  if (plan.ignore.length) {
    const path = join(folder, '.gitignore');
    await writeFile(path, withIgnored(await textOf(path), plan.ignore));
  }
  const settings = join(folder, '.env');
  await writeFile(
    settings,
    withSettings(await textOf(settings), {
      MISSIONGLASS_ENDPOINT: host.endpoint,
      MISSIONGLASS_PROJECT_ID: mine.id,
      MISSIONGLASS_API_KEY: key,
    }),
    { mode: 0o600 },
  );
  const { file, run } = plan.example;
  if (!plan.example.exists)
    await writeFile(
      join(folder, file),
      EXAMPLES[plan.kind].text(mine.settings.capture.messageContent),
      { flag: 'wx' },
    );

  host.say(`Running ${file}`);
  const missions = async () =>
    answerOf<MissionSummary[]>(
      await host.request('GET', `/api/projects/${encodeURIComponent(mine.id)}/missions`),
    );
  const before = new Set((await missions()).map(({ id }) => id));
  await runIn(folder, run, host);
  // Recording never disturbs an agent, so a program also ends well when nothing arrived.
  const mission = (await missions()).find(({ id }) => !before.has(id));
  if (!mission) throw new SetupError(`${file} ran, but no mission arrived.`);
  return { projectId: mine.id, missionId: mission.id };
}

/** Says why the folder cannot be set up as it is, or null. */
export async function obstacle(folder: string): Promise<string | null> {
  return (await isTracked(folder, '.env'))
    ? 'Git keeps a copy of .env in this folder, so the project key would end up in your commits.'
    : null;
}

const windows = process.platform === 'win32';

function runIn(folder: string, command: Command, { log, signal }: Host): Promise<void> {
  log(`\n> ${show(command, folder)}\n`);
  // Set for another project, these would win over the .env file.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(MISSIONGLASS_|ELECTRON_RUN_AS)/.test(key)),
  );
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(command.program, command.args, {
      cwd: folder,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // On Windows npm and its like are scripts, which only a shell can run. Their arguments are fixed
      // words. Elsewhere, a group of its own lets a cancelled command take its children along.
      ...(windows ? { shell: /^(npm|pnpm|yarn)$/.test(command.program) } : { detached: true }),
    });
    const stop = () => end(child);
    signal.addEventListener('abort', stop, { once: true });
    let output = '';
    const hear = (data: Buffer) => {
      const text = data.toString();
      output = (output + text).slice(-4000);
      log(text);
    };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.once('error', (error: NodeJS.ErrnoException) => {
      signal.removeEventListener('abort', stop);
      reject(
        error.code === 'ENOENT'
          ? new SetupError(`“${command.program}” was not found. Install it and try again.`)
          : error,
      );
    });
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason as Error);
      else if (code === 0) resolve();
      else
        reject(
          new SetupError(`“${show(command, folder)}” did not work. ${reasonIn(output)}`.trim()),
        );
    });
  });
}

/** The line of an error message that says the most. */
function reasonIn(output: string): string {
  const lines = output.split(/\r?\n/).map((line) => line.trim());
  const line =
    lines.findLast((text) => /error|ERR_|not found/i.test(text)) ?? lines.findLast(Boolean);
  return line?.slice(0, 200) ?? '';
}

function end(child: ChildProcess) {
  if (!child.pid) return;
  if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // It has just ended.
    }
}
