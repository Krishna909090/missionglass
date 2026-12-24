import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  FITTING,
  readConnection,
  SETTINGS_FILE,
  withConnection,
  withoutConnection,
  type Connection,
} from '@missionglass/claude-code/settings';
import type { Project } from '@missionglass/shared';
import { isTracked, notIgnored, withIgnored } from './folder';
import { answerOf, textOf, type Connected, type Host } from './steps';

type Server = Pick<Host, 'endpoint' | 'request'>;

const settingsOf = (folder: string) => join(folder, SETTINGS_FILE);
/** Whether Claude Code reports to Missionglass in this folder. */
export const claudeConnected = async (folder: string) =>
  readConnection(await textOf(settingsOf(folder))) !== null;

/** The project that Claude Code reports to in this folder, unless it is gone or has a new key. */
export async function claudeProject(
  folder: string,
  { request }: Pick<Server, 'request'>,
): Promise<Connected | null> {
  const connection = readConnection(await textOf(settingsOf(folder)));
  if (!connection) return null;
  const projects = await answerOf<Project[]>(await request('GET', '/api/projects'));
  // Asking with the key would count as a sign of life from Claude Code.
  const project = projects.find((p) => p.keyPrefix && connection.key.startsWith(p.keyPrefix));
  return project ? { project, key: connection.key } : null;
}

/** Says why Claude Code cannot be connected in this folder as it is, or null. */
export async function claudeObstacle(folder: string): Promise<string | null> {
  if (await isTracked(folder, SETTINGS_FILE))
    return `Git keeps a copy of ${SETTINGS_FILE} in this folder, so the project key would end up in your commits.`;
  try {
    withoutConnection(await textOf(settingsOf(folder)));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export const claudeNotIgnored = (folder: string) => notIgnored(folder, [SETTINGS_FILE]);

/** Makes a project that fits the way Claude Code works. */
export async function newClaudeProject(
  { name, keepText }: { name: string; keepText: boolean },
  { request }: Pick<Server, 'request'>,
): Promise<Connected> {
  const made = await answerOf<Connected>(
    await request('POST', '/api/projects', { name, captureMessageContent: keepText }),
  );
  await answerOf(
    await request('PATCH', `/api/projects/${encodeURIComponent(made.project.id)}`, {
      monitor: FITTING.monitor,
      ...(keepText && { capture: FITTING.capture }),
    }),
  );
  return made;
}

/** Tells Claude Code to report each step in this folder. A session that is open does so at once. */
export async function connectClaudeCode(folder: string, connection: Connection) {
  // Before the key is there, so that no commit can catch it.
  const ignore = await claudeNotIgnored(folder);
  if (ignore.length) {
    const path = join(folder, '.gitignore');
    await writeFile(path, withIgnored(await textOf(path), ignore));
  }
  const path = settingsOf(folder);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, withConnection(await textOf(path), connection), { mode: 0o600 });
}

export async function disconnectClaudeCode(folder: string) {
  const path = settingsOf(folder);
  await writeFile(path, withoutConnection(await textOf(path)));
}

/**
 * The server takes another port when its own is taken. Claude Code would then report to an address
 * where nobody listens, so the folder gets the new one.
 */
export async function followServer(folder: string, server: Server): Promise<boolean> {
  const path = settingsOf(folder);
  const connection = readConnection(await textOf(path));
  if (!connection || connection.endpoint === server.endpoint) return false;
  const answers = await fetch(`${connection.endpoint}/health`, {
    signal: AbortSignal.timeout(2000),
  }).then(
    ({ ok }) => ok,
    () => false,
  );
  // The desktop app uses the same data, and may be the one that listens there.
  if (answers || !(await claudeProject(folder, server))) return false;
  await writeFile(
    path,
    withConnection(await textOf(path), { endpoint: server.endpoint, key: connection.key }),
  );
  return true;
}

/**
 * When Claude Code last worked in a folder, or 0. It writes a file for each session, and this only
 * looks at the times of these files. It never opens them.
 */
export async function claudeLastWorked(folder: string): Promise<number> {
  try {
    const home = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
    const name = (await realpath(folder)).replace(/[^A-Za-z0-9]/g, '-');
    const sessions = join(home, 'projects', name);
    const files = (await readdir(sessions)).filter((file) => file.endsWith('.jsonl'));
    const times = await Promise.all(
      files.map(async (file) => (await stat(join(sessions, file))).mtimeMs),
    );
    return Math.max(0, ...times);
  } catch {
    return 0; // It has never worked here.
  }
}
