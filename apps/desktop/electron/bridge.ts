/** The whole surface the UI has into the desktop process. Shared by main, preload and renderer. */
export type BackendState =
  | { phase: 'starting' }
  | { phase: 'ready'; endpoint: string; token: string }
  | { phase: 'failed'; reason: string };

export interface DesktopBridge {
  getBackend(): Promise<BackendState>;
  onBackend(listener: (state: BackendState) => void): () => void;
  restartBackend(): Promise<void>;
  showDataFolder(): Promise<void>;
  /** Only in VS Code. */
  editor?: EditorBridge;
}

/** A screen that something outside the page asks for. */
export interface Target {
  page: 'overview' | 'missions' | 'mission' | 'alerts' | 'connect';
  projectId?: string;
  missionId?: string;
  alertId?: string;
  /** Something that began by itself. It is only shown to someone who waits for it. */
  follow?: boolean;
}

/**
 * In VS Code the page is a tab without any network access, not even to this computer. The extension
 * holds the credentials and passes requests and live messages on.
 */
export interface EditorBridge {
  request(method: string, path: string, body?: unknown): Promise<{ status: number; text: string }>;
  /** Live messages as text, until `onClose` is called. Returns a function that stops them. */
  live(onMessage: (text: string) => void, onClose: () => void): () => void;
  /** Asks where to save the answer to a GET request, and saves it there. */
  save(path: string, filename: string): Promise<void>;
  onOpen(listener: (target: Target) => void): () => void;
  /** Connects the open folder. The extension asks before it changes anything. */
  setUpFolder(): void;
  /** Shows the work of Claude Code in the open folder. The extension asks first, too. */
  connectClaudeCode(): void;
  /** The projects that Claude Code reports to from the open folders, now and whenever that changes. */
  onClaudeCode(listener: (projectIds: string[]) => void): () => void;
}

export const CHANNELS = {
  get: 'backend:get',
  changed: 'backend:changed',
  restart: 'backend:restart',
  showData: 'data:show',
} as const;

/** Main process to backend process, passed once at start. */
export interface BackendConfig {
  databasePath: string;
  /** Where the app kept its data under its former name, or null when there is nothing to look for. */
  formerDatabasePath: string | null;
  adminToken: string;
  port: number;
  allowedOrigins: string[];
  version: string;
  demoSpeed: number;
}
export type BackendReport =
  { type: 'ready'; endpoint: string } | { type: 'failed'; reason: string };
