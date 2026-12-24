import type { BackendState, Target } from '../../desktop/electron/bridge';

/** From the tab to the extension. */
export type FromPage =
  | { type: 'hello' }
  | { type: 'request'; id: number; method: string; path: string; body?: unknown }
  | { type: 'live' }
  | { type: 'save'; id: number; path: string; filename: string }
  | { type: 'restart' }
  | { type: 'setUp' }
  | { type: 'connectClaudeCode' }
  | { type: 'showData' };

/** From the extension to the tab. */
export type ToPage =
  | { type: 'state'; state: BackendState }
  | { type: 'answer'; id: number; status: number; text: string }
  | { type: 'problem'; id: number; reason: string }
  | { type: 'message'; text: string }
  | { type: 'closed' }
  | { type: 'open'; target: Target }
  | { type: 'claudeCode'; projectIds: string[] };
