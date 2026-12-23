import { expect, it } from 'vitest';
import type { AgentRadarEvent, StoredEvent } from '@agentradar/event-protocol';
import { buildMissionView, byOccurrence } from '../src/index';

const event = (seq: number, input: Partial<AgentRadarEvent>): StoredEvent => {
  const at = new Date(1_700_000_000_000 + seq * 1000).toISOString();
  return {
    schemaVersion: '1.0',
    eventId: `e${seq}`,
    eventType: 'agent.started',
    projectId: 'p',
    missionId: 'm',
    occurredAt: at,
    receivedAt: at,
    seq,
    ...input,
  };
};
const events = [
  event(1, { eventType: 'mission.started', payload: { goal: 'G' } }),
  event(2, { eventType: 'agent.registered', agentId: 'a', payload: { agentName: 'Ada' } }),
  event(3, {
    eventType: 'agent.message.sent',
    agentId: 'a',
    receiverAgentId: 'b',
    payload: { usage: { inputTokens: 3 } },
  }),
  event(4, { eventType: 'agent.message.received', agentId: 'b', receiverAgentId: 'a' }),
  event(5, { eventType: 'agent.handoff', agentId: 'a', receiverAgentId: 'b' }),
  event(6, {
    eventType: 'agent.tool.completed',
    agentId: 'b',
    payload: { toolName: 't', error: { code: 'E' } },
  }),
  event(7, { eventType: 'mission.completed' }),
];

it('derives agents, edges and totals from events alone', () => {
  const view = buildMissionView(events);
  expect(view).toMatchObject({ goal: 'G', status: 'completed', endedAt: events[6]!.occurredAt });
  expect(view.agents.find((a) => a.id === 'a')).toMatchObject({
    name: 'Ada',
    state: 'waiting',
    sent: 2,
    inputTokens: 3,
    outputTokens: null,
  });
  expect(view.agents.find((a) => a.id === 'b')).toMatchObject({
    received: 2,
    toolFailures: 1,
    lastError: 'E',
    costUsd: null,
  });
  // The receipt describes the same message, so it must not add a second edge.
  expect(view.edges).toHaveLength(1);
  expect(view.edges[0]).toMatchObject({ from: 'a', to: 'b', messages: 1, handoffs: 1, lastSeq: 5 });
});

it('replays any prefix', () => {
  const view = buildMissionView(events.slice(0, 2));
  expect(view).toMatchObject({ status: 'running', endedAt: null, edges: [] });
  expect(view.agents.map((a) => a.state)).toEqual(['starting']);
});

it('orders late arrivals by when they happened', () => {
  const late = { ...events[1]!, seq: 99 };
  expect([events[2]!, late].sort(byOccurrence).map((e) => e.eventId)).toEqual(['e2', 'e3']);
});
