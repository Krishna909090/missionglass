import { startServer, type RunningServer } from '@missionglass/server';
import { carryOver } from '@missionglass/storage';
import type { BackendConfig, BackendReport } from './bridge';

/** Entry point of the backend process. The app starts it, watches it and stops it. */
const parent = process.parentPort;
const report = (message: BackendReport) => parent.postMessage(message);
let server: RunningServer | null = null;

parent.on(
  'message',
  ({ data }: { data: { type: 'start'; config: BackendConfig } | { type: 'stop' } }) => {
    if (data.type === 'start') {
      const { formerDatabasePath, ...config } = data.config;
      try {
        if (formerDatabasePath) carryOver(formerDatabasePath, config.databasePath);
      } catch (error) {
        // The old file is untouched, so starting empty loses nothing.
        console.error('Could not take over the data of the former app:', error);
      }
      startServer(config).then(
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
