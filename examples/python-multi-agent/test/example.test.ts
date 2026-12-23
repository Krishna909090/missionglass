import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StoredEvent } from '@missionglass/event-protocol';
import { buildMissionView } from '@missionglass/mission-model';
import type { Alert } from '@missionglass/shared';
import { harness } from '../../../apps/server/test/helpers';

const main = fileURLToPath(new URL('../main.py', import.meta.url));
const source = fileURLToPath(new URL('../../../packages/sdk-python/src', import.meta.url));

const python = ['python3', 'python', 'python3.13', 'python3.12', 'python3.11', 'python3.10'].find(
  (command) => {
    try {
      execFileSync(command, ['-c', 'import sys; sys.exit(sys.version_info < (3, 10))'], {
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  },
);

let h: Awaited<ReturnType<typeof harness>>;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.server.close());

async function run(...options: string[]) {
  const { id, key } = await h.project({
    capture: { messageContent: true, toolInputs: true, toolOutputs: true },
  });
  const { stdout, stderr } = await promisify(execFile)(python!, [main, '--fast', ...options], {
    env: {
      ...process.env,
      PYTHONPATH: source,
      PYTHONDONTWRITEBYTECODE: '1',
      MISSIONGLASS_ENDPOINT: h.server.endpoint,
      MISSIONGLASS_PROJECT_ID: id,
      MISSIONGLASS_API_KEY: key,
    },
  });
  // The SDK warns here about every event that the server did not take.
  expect(stderr).toBe('');
  h.server.core.runChecks();
  const missionId = /Open (\S+) in/.exec(stdout)?.[1];
  const events = await h.get<StoredEvent[]>(`/api/projects/${id}/events?missionId=${missionId}`);
  const alerts = await h.get<Alert[]>('/api/alerts');
  return { events, view: buildMissionView(events), alerts };
}

describe.skipIf(!python)('Python example', () => {
  it('sends a real mission from the Python SDK to the store', async () => {
    const { events, view, alerts } = await run();
    expect(view.status).toBe('completed');
    expect(view.agents.map((a) => [a.id, a.state])).toEqual([
      ['architect', 'completed'],
      ['developer', 'completed'],
      ['reviewer', 'completed'],
    ]);
    expect(events.filter((e) => e.eventType === 'agent.tool.completed')).toHaveLength(4);
    expect(events.find((e) => e.eventType === 'agent.handoff')?.payload?.message).toContain(
      'slugify',
    );
    expect(alerts).toEqual([]);
  });

  it('triggers a loop alert when the developer ignores the review', async () => {
    const { view, alerts } = await run('--loop');
    expect(view.status).toBe('failed');
    expect(alerts.map((a) => a.rule)).toContain('repeated_message');
  });
});
