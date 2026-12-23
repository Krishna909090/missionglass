import { afterEach, beforeEach, expect, it } from 'vitest';
import { AgentRadar } from '@agentradar/sdk';
import type { StoredEvent } from '@agentradar/event-protocol';
import { buildMissionView } from '@agentradar/mission-model';
import type { Alert } from '@agentradar/shared';
import { harness } from '../../../apps/server/test/helpers';
import { runMission } from '../main';

let h: Awaited<ReturnType<typeof harness>>;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.server.close());

async function run(loop: boolean) {
  const { id, key } = await h.project({ capture: { messageContent: true } });
  const radar = new AgentRadar({
    endpoint: h.server.endpoint,
    projectId: id,
    apiKey: key,
    capture: { messageContent: true },
  });
  const result = await runMission(radar, { loop, pauseMs: 1 });
  await radar.close();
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
