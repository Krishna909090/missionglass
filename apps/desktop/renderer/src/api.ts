import type { LiveMessage } from '@missionglass/shared';
import type { BackendState, DesktopBridge } from '../../electron/bridge';

declare global {
  interface Window {
    missionglass: DesktopBridge;
  }
}

export type Connection = 'connecting' | 'live' | 'lost' | 'failed';

export class ApiError extends Error {}

/** Talks to the local server and keeps one live connection to it. */
class Api {
  private backend: BackendState = { phase: 'starting' };
  private closeLive: (() => void) | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private wasLive = false;
  private readonly messageListeners = new Set<(message: LiveMessage) => void>();
  private readonly stateListeners = new Set<() => void>();
  connection: Connection = 'connecting';
  /** Goes up with every new live connection, so views know to load what they missed. */
  generation = 0;
  failure = '';

  start() {
    window.missionglass.onBackend((state) => this.setBackend(state));
    void window.missionglass.getBackend().then((state) => this.setBackend(state));
  }

  onMessage = (listener: (message: LiveMessage) => void) => {
    this.messageListeners.add(listener);
    return () => void this.messageListeners.delete(listener);
  };
  onState = (listener: () => void) => {
    this.stateListeners.add(listener);
    return () => void this.stateListeners.delete(listener);
  };

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.fetch(method, path, body);
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
  get = <T>(path: string) => this.request<T>('GET', path);

  async download(path: string, filename: string) {
    const { editor } = window.missionglass;
    if (editor) return editor.save(path, filename);
    const blob = await (await this.fetch('GET', path)).blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }

  private async fetch(method: string, path: string, body?: unknown): Promise<Response> {
    if (this.backend.phase !== 'ready') throw new ApiError('The local server is not running yet.');
    const { editor } = window.missionglass;
    let response: Response;
    try {
      if (editor) {
        const { status, text } = await editor.request(method, path, body);
        // A response such as 204 must not have a body, not even an empty one.
        response = new Response(text || null, { status });
      } else {
        response = await fetch(this.backend.endpoint + path, {
          method,
          headers: {
            Authorization: `Bearer ${this.backend.token}`,
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
          },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
      }
    } catch {
      throw new ApiError('The local server did not answer.');
    }
    if (!response.ok) {
      const problem = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(problem?.error ?? `The local server answered with ${response.status}.`);
    }
    return response;
  }

  private setBackend(state: BackendState) {
    const before = this.backend;
    this.backend = state;
    if (state.phase === 'failed') {
      this.failure = state.reason;
      this.setConnection('failed');
    } else if (state.phase === 'ready') {
      if (before.phase !== 'ready' || before.endpoint !== state.endpoint) this.connect();
    } else if (this.connection !== 'live') {
      this.setConnection(this.wasLive ? 'lost' : 'connecting');
    }
  }

  private connect() {
    clearTimeout(this.retry);
    if (this.backend.phase !== 'ready') return;
    const { endpoint, token } = this.backend;
    this.closeLive?.();
    const receive = (text: string) => {
      const message = JSON.parse(text) as LiveMessage;
      if (message.type === 'ready') {
        this.wasLive = true;
        this.generation++;
        this.setConnection('live');
      }
      for (const listener of this.messageListeners) listener(message);
    };
    const closed = () => {
      if (this.closeLive !== close) return;
      if (this.connection !== 'failed') this.setConnection(this.wasLive ? 'lost' : 'connecting');
      this.retry = setTimeout(() => this.connect(), 1000);
    };
    const { editor } = window.missionglass;
    const close = editor
      ? editor.live(receive, closed)
      : openSocket(endpoint, token, receive, closed);
    this.closeLive = close;
  }

  private setConnection(connection: Connection) {
    this.connection = connection;
    for (const listener of this.stateListeners) listener();
  }
}

function openSocket(
  endpoint: string,
  token: string,
  receive: (text: string) => void,
  closed: () => void,
): () => void {
  const socket = new WebSocket(`${endpoint.replace('http', 'ws')}/live`);
  socket.onopen = () => socket.send(JSON.stringify({ token }));
  socket.onmessage = (event) => receive(String(event.data));
  socket.onclose = closed;
  return () => socket.close();
}

export const api = new Api();
export const paths = {
  project: (id: string) => `/api/projects/${encodeURIComponent(id)}`,
  mission: (id: string, missionId: string) =>
    `/api/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}`,
  agents: (id: string) => `/api/projects/${encodeURIComponent(id)}/agents`,
  agent: (id: string, agentId: string) =>
    `/api/projects/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}`,
  team: (teamId: string) => `/api/teams/${encodeURIComponent(teamId)}`,
};
