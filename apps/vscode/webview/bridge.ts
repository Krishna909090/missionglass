import type { BackendState, DesktopBridge, Target } from '../../desktop/electron/bridge';
import type { FromPage, ToPage } from '../src/messages';

declare function acquireVsCodeApi(): { postMessage(message: FromPage): void };

/** Gives the user interface what the desktop app's preload script gives it, by way of messages. */
const vscode = acquireVsCodeApi();
const send = (message: FromPage) => vscode.postMessage(message);

let state: BackendState = { phase: 'starting' };
let target: Target | null = null;
let lastId = 0;
let live: { onMessage: (text: string) => void; onClose: () => void } | null = null;
const states = new Set<(state: BackendState) => void>();
const targets = new Set<(target: Target) => void>();
let claudeCode: string[] = [];
const claudeListeners = new Set<(projectIds: string[]) => void>();
type Answer = { status: number; text: string };
const waiting = new Map<number, { resolve(answer: Answer): void; reject(error: Error): void }>();

const ask = (message: (id: number) => FromPage) =>
  new Promise<Answer>((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    send(message(id));
  });

const bridge: DesktopBridge = {
  getBackend: () => Promise.resolve(state),
  onBackend(listener) {
    states.add(listener);
    return () => states.delete(listener);
  },
  restartBackend: async () => send({ type: 'restart' }),
  showDataFolder: async () => send({ type: 'showData' }),
  editor: {
    request: (method, path, body) => ask((id) => ({ type: 'request', id, method, path, body })),
    save: async (path, filename) =>
      void (await ask((id) => ({ type: 'save', id, path, filename }))),
    live(onMessage, onClose) {
      const mine = { onMessage, onClose };
      live = mine;
      send({ type: 'live' });
      return () => {
        if (live === mine) live = null;
      };
    },
    setUpFolder: () => send({ type: 'setUp' }),
    connectClaudeCode: () => send({ type: 'connectClaudeCode' }),
    onClaudeCode(listener) {
      claudeListeners.add(listener);
      listener(claudeCode);
      return () => claudeListeners.delete(listener);
    },
    onOpen(listener) {
      targets.add(listener);
      if (target) listener(target);
      target = null;
      return () => targets.delete(listener);
    },
  },
};
window.missionglass = bridge;

window.addEventListener('message', ({ data }: MessageEvent<ToPage>) => {
  switch (data.type) {
    case 'state':
      state = data.state;
      for (const listener of states) listener(state);
      return;
    case 'message':
      return live?.onMessage(data.text);
    case 'closed': {
      const ended = live;
      live = null;
      return ended?.onClose();
    }
    case 'open':
      if (targets.size === 0) target = data.target;
      for (const listener of targets) listener(data.target);
      return;
    case 'claudeCode':
      claudeCode = data.projectIds;
      for (const listener of claudeListeners) listener(claudeCode);
      return;
    case 'answer':
      waiting.get(data.id)?.resolve(data);
      waiting.delete(data.id);
      return;
    case 'problem':
      waiting.get(data.id)?.reject(new Error(data.reason));
      waiting.delete(data.id);
  }
});

// The page has its own colours in a dark and a light set, and shows the one that fits the editor.
const root = document.documentElement;
const followTheme = () => {
  const kind = document.body.dataset.vscodeThemeKind ?? '';
  root.dataset.theme = kind.endsWith('light') ? 'light' : 'dark';
};
root.dataset.editor = '';
followTheme();
new MutationObserver(followTheme).observe(document.body, {
  attributeFilter: ['data-vscode-theme-kind'],
});

send({ type: 'hello' });
