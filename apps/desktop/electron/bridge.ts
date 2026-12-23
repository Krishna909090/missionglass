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
  sdkPackage: string | null;
  pythonPackage: string | null;
  demoSpeed: number;
}
export type BackendReport =
  { type: 'ready'; endpoint: string } | { type: 'failed'; reason: string };
