import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  FITTING,
  isComplete,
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
/** Where Claude Code reports to in this folder, or null. */
export const claudeConnection = async (folder: string) =>
  readConnection(await textOf(settingsOf(folder)));

/** The project that Claude Code reports to in this folder, unless it is gone or has a new key. */
export async function claudeProject(
  folder: string,
  { request }: Pick<Server, 'request'>,
): Promise<Connected | null> {
  const connection = await claudeConnection(folder);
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

/** A project with a new key and settings that fit the way Claude Code works: an earlier one, or a new one. */
export async function readyClaudeProject(
  { name, keepText, earlier }: { name: string; keepText: boolean; earlier: Project | null },
  { request }: Pick<Server, 'request'>,
): Promise<Connected> {
  const pathOf = ({ id }: Project) => `/api/projects/${encodeURIComponent(id)}`;
  const { project, key } = earlier
    ? {
        project: earlier,
        ...(await answerOf<{ key: string }>(await request('POST', `${pathOf(earlier)}/key`))),
      }
    : await answerOf<Connected>(
        await request('POST', '/api/projects', { name, captureMessageContent: keepText }),
      );
  const capture = keepText
    ? FITTING.capture
    : { messageContent: false, toolInputs: false, toolOutputs: false };
  await answerOf(await request('PATCH', pathOf(project), { monitor: FITTING.monitor, capture }));
  return { project, key };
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

/** Brings the commands in a connected folder up to date. Returns whether anything had to change. */
export async function refreshConnection(folder: string, server: Server): Promise<boolean> {
  const path = settingsOf(folder);
  const text = await textOf(path);
  const connection = readConnection(text);
  if (!connection) return false;
  const moved = await hasMoved(folder, connection, server);
  if (!moved && isComplete(text)) return false;
  const endpoint = moved ? server.endpoint : connection.endpoint;
  await writeFile(path, withConnection(await textOf(path), { endpoint, key: connection.key }));
  return true;
}

/**
 * The server takes another port when its own is taken. Claude Code would then report to an address
 * where nobody listens.
 */
async function hasMoved(folder: string, connection: Connection, server: Server): Promise<boolean> {
  if (connection.endpoint === server.endpoint) return false;
  const answers = await fetch(`${connection.endpoint}/health`, {
    signal: AbortSignal.timeout(2000),
  }).then(
    ({ ok }) => ok,
    () => false,
  );
  // The desktop app uses the same data, and may be the one that listens there.
  return !answers && (await claudeProject(folder, server)) !== null;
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
