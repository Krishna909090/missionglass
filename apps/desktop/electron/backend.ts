import { startServer, type RunningServer } from '@agentradar/server';
import type { BackendConfig, BackendReport } from './bridge';

/** Entry point of the backend process. The app starts it, watches it and stops it. */
const parent = process.parentPort;
const report = (message: BackendReport) => parent.postMessage(message);
let server: RunningServer | null = null;

parent.on(
  'message',
  ({ data }: { data: { type: 'start'; config: BackendConfig } | { type: 'stop' } }) => {
    if (data.type === 'start') {
      startServer(data.config).then(
        (running) => {
          server = running;
          report({ type: 'ready', endpoint: running.endpoint });
        },
        (error: unknown) =>
          report({
            type: 'failed',
            reason: error instanceof Error ? error.message : String(error),
          }),
      );
    } else {
      void Promise.resolve(server?.close()).finally(() => process.exit(0));
    }
  },
);
