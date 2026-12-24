import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '@missionglass/server';
import { carryOver } from '@missionglass/storage';
import { DATABASE } from './database';
import { removeRecord, writeRecord } from './record';

/** From the window that starts the server. */
export interface ServerConfig {
  dataFolder: string;
  /** Where the desktop app kept its data under its former name, or null to not look for it. */
  formerDatabasePath: string | null;
  port: number;
  version: string;
  build: number;
  /** How long the server stays when no window is connected. A window that reloads takes a moment. */
  idleMs: number;
  demoSpeed: number;
}
/** "taken" means that another window has started the server already. */
export type ServerReport = { type: 'ready' | 'taken' } | { type: 'failed'; reason: string };

/**
 * The local server as a process of its own, shared by all VS Code windows. It belongs to no window,
 * so closing the one that started it interrupts nothing. It ends by itself after the last one.
 */
process.once('message', (config: ServerConfig) => {
  run(config).catch((error: unknown) =>
    leave({ type: 'failed', reason: error instanceof Error ? error.message : String(error) }),
  );
});

function leave(report: ServerReport) {
  if (process.send) process.send(report, () => process.exit(0));
  else process.exit(0);
}

async function run(config: ServerConfig) {
  const { dataFolder } = config;
  mkdirSync(dataFolder, { recursive: true, mode: 0o700 });
  const lock = takeLock(join(dataFolder, 'vscode-server.lock'));
  if (!lock) return leave({ type: 'taken' });

  const databasePath = join(dataFolder, DATABASE);
  try {
    if (config.formerDatabasePath) carryOver(config.formerDatabasePath, databasePath);
  } catch (error) {
    // The old file is untouched, so starting empty loses nothing.
    console.error('Could not take over the data of the former app:', error);
  }
  const token = randomBytes(32).toString('hex');
  const server = await startServer({
    databasePath,
    adminToken: token,
    port: config.port,
    // The tab has no network access and the extension sends no Origin, so no page may call.
    allowedOrigins: [],
    version: config.version,
    demoSpeed: config.demoSpeed,
    followOtherWriters: true,
  });
  writeRecord(dataFolder, {
    endpoint: server.endpoint,
    token,
    pid: process.pid,
    build: config.build,
  });
  process.send?.({ type: 'ready' } satisfies ServerReport);

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    removeRecord(dataFolder);
    void server.close().finally(() => {
      lock.close();
      process.exit(0);
    });
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  let lastSeen = Date.now();
  setInterval(() => {
    if (server.viewers() > 0) lastSeen = Date.now();
    else if (Date.now() - lastSeen > config.idleMs) stop();
  }, 250);
}

/**
 * Lets one process at a time run the server for a data folder. SQLite's file lock is used because
 * the system releases it when the process ends in any way, so it can never be left behind.
 */
function takeLock(path: string): DatabaseSync | null {
  const lock = new DatabaseSync(path);
  try {
    lock.exec('BEGIN EXCLUSIVE');
    return lock;
  } catch (error) {
    lock.close();
    if ((error as { errcode?: number }).errcode === 5) return null; // SQLITE_BUSY
    throw error;
  }
}
