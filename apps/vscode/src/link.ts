import { fork } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import WebSocket from 'ws';
import type { ServerConfig, ServerReport } from './backend';
import { readRecord, type ServerRecord } from './record';

export type LinkState =
  | { phase: 'starting' }
  | { phase: 'ready'; endpoint: string }
  | { phase: 'failed'; reason: string };

export interface LinkOptions extends ServerConfig {
  /** The built backend.ts. */
  backend: string;
  /** Where the server writes its errors, or null to drop them. */
  logFile: string | null;
  /** The first pause before trying again. Each one after it is twice as long. */
  retryMs?: number;
}

const MAX_FAILURES = 6;
const ANSWER_WITHIN_MS = 4000;
const START_WITHIN_MS = 15_000;
const STABLE_AFTER_MS = 10_000;

/**
 * Connects one VS Code window to the local server. It joins the server of another window if there is
 * one, starts it if not, and does the same again whenever the connection is lost.
 */
export class ServerLink {
  state: LinkState = { phase: 'starting' };
  private running = false;
  private disposed = false;
  private server: ServerRecord | null = null;
  private socket: WebSocket | null = null;
  private readonly stateListeners = new Set<() => void>();
  private readonly messageListeners = new Set<(text: string) => void>();

  constructor(private readonly options: LinkOptions) {}

  onState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => void this.stateListeners.delete(listener);
  }
  /** Live messages of the server, as the text it sent. */
  onMessage(listener: (text: string) => void): () => void {
    this.messageListeners.add(listener);
    return () => void this.messageListeners.delete(listener);
  }

  /** Does nothing when the link is already up or being made. */
  start() {
    if (this.running || this.disposed) return;
    this.running = true;
    void this.run().finally(() => (this.running = false));
  }

  dispose() {
    this.disposed = true;
    this.socket?.close();
  }

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    if (!this.server) throw new Error('The local server is not running yet.');
    return fetch(this.server.endpoint + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.server.token}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  }

  private async run() {
    const { retryMs = 250 } = this.options;
    this.setState({ phase: 'starting' });
    for (let failures = 0; !this.disposed;) {
      let reason = 'Another VS Code window is running the local server, but it does not answer.';
      const record = readRecord(this.options.dataFolder);
      const since = Date.now();
      if (record && (await this.stayWith(record))) {
        if (this.disposed) return;
        this.setState({ phase: 'starting' });
        // Goes ahead at once, while windows with the older version still wait for their first pause.
        if (record.build < this.options.build && (await gone(record.pid))) {
          if ((await this.launch().catch(() => null)) === 'ready') continue;
        }
        if (Date.now() - since > STABLE_AFTER_MS) failures = 0;
        reason = 'The local server keeps stopping.';
      } else {
        if (this.disposed) return;
        try {
          if ((await this.launch()) === 'ready') continue;
        } catch (error) {
          reason = error instanceof Error ? error.message : String(error);
        }
      }
      if (++failures > MAX_FAILURES) return this.setState({ phase: 'failed', reason });
      await sleep(retryMs * 2 ** (failures - 1));
    }
  }

  /** Returns when the connection ends: true if there was one, false if the server never answered. */
  private stayWith(record: ServerRecord): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new WebSocket(`${record.endpoint.replace('http', 'ws')}/live`);
      this.socket = socket;
      let answered = false;
      const deadline = setTimeout(() => socket.terminate(), ANSWER_WITHIN_MS);
      socket.on('open', () => socket.send(JSON.stringify({ token: record.token })));
      socket.on('message', (data: Buffer) => {
        const text = data.toString();
        if (!answered) {
          // The first message says that the token was right, so this really is our server.
          answered = true;
          clearTimeout(deadline);
          // Left from before an update. Windows with the older version then join the new one.
          if (record.build < this.options.build && signal(record.pid, 'SIGTERM')) return;
          this.server = record;
          this.setState({ phase: 'ready', endpoint: record.endpoint });
        }
        for (const listener of this.messageListeners) listener(text);
      });
      socket.on('error', () => socket.terminate());
      socket.on('close', () => {
        clearTimeout(deadline);
        this.socket = null;
        this.server = null;
        resolve(answered);
      });
    });
  }

  private launch(): Promise<'ready' | 'taken'> {
    const { backend, logFile, dataFolder, formerDatabasePath, port } = this.options;
    const { version, build, idleMs, demoSpeed } = this.options;
    const log = logFile ? openSync(logFile, 'a', 0o600) : null;
    const child = fork(backend, [], {
      // In VS Code this is Electron, which acts as plain Node.js when told to.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      execArgv: [],
      detached: true,
      stdio: ['ignore', 'ignore', log ?? 'ignore', 'ipc'],
    });
    if (log !== null) closeSync(log);
    let deadline: NodeJS.Timeout | undefined;
    return new Promise<'ready' | 'taken'>((resolve, reject) => {
      deadline = setTimeout(() => {
        child.kill();
        reject(new Error('The local server took too long to start.'));
      }, START_WITHIN_MS);
      child.once('message', (report: ServerReport) => {
        if (report.type === 'failed') reject(new Error(report.reason));
        else resolve(report.type);
      });
      child.once('error', reject);
      child.once('exit', (code) => reject(new Error(`The local server stopped (code ${code}).`)));
      child.send({
        dataFolder,
        formerDatabasePath,
        port,
        version,
        build,
        idleMs,
        demoSpeed,
      } satisfies ServerConfig);
    }).finally(() => {
      clearTimeout(deadline);
      // From here on the server lives by itself.
      if (child.connected) child.disconnect();
      child.unref();
    });
  }

  private setState(state: LinkState) {
    this.state = state;
    for (const listener of this.stateListeners) listener();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function signal(pid: number, name: 'SIGTERM' | 0): boolean {
  try {
    return process.kill(pid, name);
  } catch {
    return false;
  }
}

/** Waits a few seconds at most for a process to end. */
async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 150; i++) {
    if (!signal(pid, 0)) return true;
    await sleep(20);
  }
  return false;
}
