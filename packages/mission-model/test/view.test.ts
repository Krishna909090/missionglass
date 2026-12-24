import { expect, it } from 'vitest';
import type { MissionglassEvent, StoredEvent } from '@missionglass/event-protocol';
import { buildMissionView, byOccurrence, onlyAgents } from '../src/index';

const event = (seq: number, input: Partial<MissionglassEvent>): StoredEvent => {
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

const named = (names: string[]) => names.join(' ');
const step = (seq: number, agentId: string, to?: string, type = 'agent.message.sent') =>
  event(seq, {
    eventType: type as MissionglassEvent['eventType'],
    agentId,
    ...(to && { receiverAgentId: to }),
  });

it('starts a stage at each handoff and records who worked in it, in order', () => {
  const { stages } = buildMissionView([
    event(1, { eventType: 'mission.started', payload: { goal: 'G' } }),
    step(2, 'a', undefined, 'agent.registered'),
    step(3, 'c', undefined, 'agent.registered'),
    step(4, 'a', 'r'),
    step(5, 'r', 'a'),
    step(6, 'r', undefined, 'agent.tool.called'),
    step(7, 'a', 'b', 'agent.handoff'),
    step(8, 'b', undefined, 'agent.started'),
    step(9, 'a', 'b', 'agent.message.received'),
    step(10, 'c', undefined, 'agent.completed'),
    event(11, { eventType: 'mission.completed' }),
  ]);
  expect(stages.map((s) => [named(s.leads), named(s.contributors), named(s.turns)])).toEqual([
    ['a', 'a r', 'a r a'],
    ['b', 'b', 'b'],
  ]);
  // Going back to a position shows the event that opened the stage.
  expect(stages.map((s) => s.position)).toEqual([4, 7]);
  expect(stages[0]!.endedAt).toBe(stages[1]!.startedAt);
  // The first stage begins with the mission, not with the first thing an agent does.
  expect(stages[0]!.startedAt).toBe(new Date(1_700_000_001_000).toISOString());
  expect(stages[1]!.endedAt).not.toBeNull();
});

it('treats work handed to several agents at once as one stage', () => {
  const { stages } = buildMissionView([
    step(1, 'a', 'b', 'agent.handoff'),
    step(2, 'a', 'c', 'agent.handoff'),
    step(3, 'b', 'c'),
    step(4, 'b', 'a', 'agent.handoff'),
  ]);
  expect(stages.map((s) => named(s.leads))).toEqual(['a', 'b c', 'a']);
  expect(stages.at(-1)).toMatchObject({ contributors: [], turns: [], endedAt: null });
});

it('has no stage before anyone acts', () =>
  expect(buildMissionView(events.slice(0, 2)).stages).toEqual([]));

it('knows which tool is running only while a call is open', () => {
  const call = (seq: number, type: string, toolCallId: string, toolName: string) =>
    event(seq, {
      eventType: type as MissionglassEvent['eventType'],
      agentId: 'a',
      payload: { toolCallId, toolName },
    });
  const calls = [
    call(1, 'agent.tool.called', '1', 'read'),
    call(2, 'agent.tool.called', '2', 'test'),
    call(3, 'agent.tool.completed', '2', 'test'),
    call(4, 'agent.tool.completed', '1', 'read'),
  ];
  const active = (n: number) => buildMissionView(calls.slice(0, n)).agents[0]!.activeTool;
  expect([1, 2, 3, 4].map(active)).toEqual(['read', 'test', 'read', null]);
  const ended = [calls[0]!, event(9, { eventType: 'mission.failed' })];
  expect(buildMissionView(ended).agents[0]!.activeTool).toBeNull();
});

it('takes a reported thinking state as it is', () => {
  const thinking = event(1, {
    eventType: 'agent.status.changed',
    agentId: 'a',
    payload: { status: 'thinking' },
  });
  expect(buildMissionView([thinking]).agents[0]!.state).toBe('thinking');
});

it('shows the person who asked without treating them as an agent', () => {
  const said = (seq: number, agentId: string, receiverAgentId: string) =>
    event(seq, { eventType: 'agent.message.sent', agentId, receiverAgentId });
  const view = buildMissionView([said(1, 'user', 'a'), said(2, 'a', 'user')]);
  expect(view.agents.map((a) => a.id).sort()).toEqual(['a', 'user']);
  expect(onlyAgents(view.agents).map((a) => a.id)).toEqual(['a']);
  expect(view.edges).toHaveLength(2);
  expect(view.stages).toMatchObject([{ leads: ['a'], contributors: ['a'], turns: ['a'] }]);
});

it('tells a mission that a person stopped from one that is done', () => {
  const end = (code: string) =>
    event(2, { eventType: 'mission.completed', payload: { error: { code, message: 'Why' } } });
  const status = (last: StoredEvent) => buildMissionView([events[0]!, last]).status;
  expect(status(end('interrupted'))).toBe('stopped');
  expect(status(event(2, { eventType: 'mission.completed' }))).toBe('completed');
});
