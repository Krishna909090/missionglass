import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** What a VS Code window needs to use the local server that another window has started. */
export interface ServerRecord {
  endpoint: string;
  token: string;
  pid: number;
  /** When the extension was built, so that a newer one can replace a server left from before. */
  build: number;
}

const pathOf = (folder: string) => join(folder, 'vscode-server.json');

export function readRecord(folder: string): ServerRecord | null {
  try {
    const { endpoint, token, pid, build } = JSON.parse(
      readFileSync(pathOf(folder), 'utf8'),
    ) as Record<string, unknown>;
    // The token is only ever sent to this computer, whatever the file says.
    if (typeof endpoint !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(endpoint))
      return null;
    if (typeof token !== 'string' || typeof pid !== 'number' || typeof build !== 'number')
      return null;
    return { endpoint, token, pid, build };
  } catch {
    return null;
  }
}

/** Only your own user account can read the file, as with the database next to it. */
export function writeRecord(folder: string, record: ServerRecord) {
  const partial = `${pathOf(folder)}.${record.pid}`;
  writeFileSync(partial, JSON.stringify(record), { mode: 0o600 });
  renameSync(partial, pathOf(folder));
}

export function removeRecord(folder: string) {
  rmSync(pathOf(folder), { force: true });
}

/** The folder in which the desktop app keeps its data, and where it was under its former name. */
export function appDataFolders(): { data: string; former: string } {
  const base =
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : process.platform === 'win32'
        ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
        : (process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'));
  return {
    data: join(base, 'Missionglass', 'data'),
    former: join(base, 'AgentRadar', 'data', 'agentradar.db'),
  };
}
