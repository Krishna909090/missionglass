import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Copies the database of an earlier name of the app to its new place, once. SQLite makes the copy,
 * so it is complete even while the old app is open. The old file is left as it is.
 */
export function carryOver(from: string, to: string): boolean {
  if (existsSync(to) || !existsSync(from)) return false;
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  const partial = `${to}.partial`;
  rmSync(partial, { force: true });
  const old = new DatabaseSync(from);
  try {
    old.exec('PRAGMA busy_timeout = 3000');
    old.prepare('VACUUM INTO ?').run(partial);
  } finally {
    old.close();
  }
  chmodSync(partial, 0o600);
  // Only a finished copy gets the real name.
  renameSync(partial, to);
  return true;
}
