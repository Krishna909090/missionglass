import { randomBytes } from 'node:crypto';
import { utilityProcess, type UtilityProcess } from 'electron';
import type { BackendConfig, BackendReport, BackendState } from './bridge';

const MAX_RESTARTS = 5;
const STABLE_AFTER_MS = 60_000;
const STOP_DEADLINE_MS = 3000;

/** Starts the backend process and restarts it if it crashes, waiting longer each time. */
export class BackendSupervisor {
  state: BackendState = { phase: 'starting' };
  private child: UtilityProcess | null = null;
  private restarts = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;
  private readonly token = randomBytes(32).toString('hex');

  constructor(
    private readonly entry: string,
    private readonly config: Omit<BackendConfig, 'adminToken'>,
    private readonly onChange: (state: BackendState) => void,
  ) {}

  start() {
    this.setState({ phase: 'starting' });
    const child = utilityProcess.fork(this.entry, [], { serviceName: 'Missionglass backend' });
    this.child = child;
    let readyAt = 0;
    let failure: string | null = null;
    child.on('message', (message: BackendReport) => {
      if (message.type === 'ready') {
        readyAt = Date.now();
        this.setState({ phase: 'ready', endpoint: message.endpoint, token: this.token });
      } else {
        failure = message.reason;
        child.kill();
      }
    });
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      if (this.stopping) return;
      if (readyAt > 0 && Date.now() - readyAt > STABLE_AFTER_MS) this.restarts = 0;
      if (this.restarts >= MAX_RESTARTS) {
        this.setState({ phase: 'failed', reason: failure ?? 'The local server keeps stopping.' });
        return;
      }
      this.setState({ phase: 'starting' });
      this.timer = setTimeout(() => this.start(), 250 * 2 ** this.restarts++);
    });
    child.postMessage({ type: 'start', config: { ...this.config, adminToken: this.token } });
  }

  async restart() {
    await this.stop();
    this.stopping = false;
    this.restarts = 0;
    this.start();
  }

  /** Lets the backend close its database, but does not wait forever. */
  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      const deadline = setTimeout(() => {
        child.kill();
        resolve();
      }, STOP_DEADLINE_MS);
      child.once('exit', () => {
        clearTimeout(deadline);
        resolve();
      });
      child.postMessage({ type: 'stop' });
    });
    this.child = null;
  }

  private setState(state: BackendState) {
    this.state = state;
    this.onChange(state);
  }
}
