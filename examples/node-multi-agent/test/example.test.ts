import { afterEach, beforeEach, expect, it } from 'vitest';
import { Missionglass } from 'missionglass';
import type { StoredEvent } from '@missionglass/event-protocol';
import { buildMissionView } from '@missionglass/mission-model';
import type { Alert } from '@missionglass/shared';
import { harness } from '../../../apps/server/test/helpers';
import { runMission } from '../main';

let h: Awaited<ReturnType<typeof harness>>;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.server.close());

async function run(loop: boolean) {
  const { id, key } = await h.project({ capture: { messageContent: true } });
  const glass = new Missionglass({
    endpoint: h.server.endpoint,
    projectId: id,
    apiKey: key,
    capture: { messageContent: true },
  });
  const result = await runMission(glass, { loop, pauseMs: 1 });
  await glass.close();
  h.server.core.runChecks();
  const events = await h.get<StoredEvent[]>(
    `/api/projects/${id}/events?missionId=${result.missionId}`,
  );
  return { ...result, view: buildMissionView(events), alerts: await h.get<Alert[]>('/api/alerts') };
}

it('sends a real mission from the SDK to the store', async () => {
  const { approved, view, alerts } = await run(false);
  expect(approved).toBe(true);
  expect(view.status).toBe('completed');
  expect(view.agents.map((a) => [a.id, a.state])).toEqual([
    ['architect', 'completed'],
    ['developer', 'completed'],
    ['reviewer', 'completed'],
  ]);
  expect(view.edges.map((e) => `${e.from}>${e.to}`)).toEqual([
    'architect>developer',
    'developer>reviewer',
    'reviewer>developer',
    'reviewer>architect',
  ]);
  expect(alerts).toEqual([]);
});

it('triggers a loop alert when the developer ignores the review', async () => {
  const { approved, view, alerts } = await run(true);
  expect(approved).toBe(false);
  expect(view.status).toBe('failed');
  expect(alerts.map((a) => a.rule)).toContain('repeated_message');
  expect(alerts.every((a) => a.evidence.length > 0)).toBe(true);
});
