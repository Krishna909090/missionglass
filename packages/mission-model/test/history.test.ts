import { expect, it } from 'vitest';
import type { MissionglassEvent, StoredEvent } from '@missionglass/event-protocol';
import { buildAgentHistory } from '../src/index';

let seq = 0;
const event = (missionId: string, input: Partial<MissionglassEvent>): StoredEvent => {
  const at = new Date(1_700_000_000_000 + ++seq * 1000).toISOString();
  return {
    schemaVersion: '1.0',
    eventId: `e${seq}`,
    eventType: 'agent.message.sent',
    projectId: 'p',
    missionId,
    occurredAt: at,
    receivedAt: at,
    seq,
    ...input,
  };
};
const say = (
  m: string,
  from: string,
  to: string,
  type: MissionglassEvent['eventType'] = 'agent.message.sent',
) => event(m, { eventType: type, agentId: from, receiverAgentId: to });
const tool = (m: string, type: 'called' | 'completed', id: string, extra = {}) =>
  event(m, {
    eventType: `agent.tool.${type}`,
    agentId: 'a',
    payload: { toolName: 'search', toolCallId: id, ...extra },
  });

const events = [
  event('m1', {
    eventType: 'agent.registered',
    agentId: 'a',
    model: 'model-1',
    payload: { agentName: 'Ada', role: 'Writer' },
  }),
  say('m1', 'a', 'b'),
  say('m1', 'b', 'a'),
  say('m1', 'b', 'a'),
  say('m1', 'c', 'a', 'agent.handoff'),
  tool('m1', 'called', '1'),
  tool('m1', 'completed', '1', { durationMs: 40, error: { message: 'boom' } }),
  tool('m1', 'called', '2', { attempt: 2 }),
  tool('m1', 'completed', '2', { durationMs: 10, usage: { inputTokens: 5 } }),
  say('m2', 'a', 'c', 'agent.handoff'),
  event('m2', { eventType: 'agent.message.received', agentId: 'a', receiverAgentId: 'c' }),
  tool('m2', 'called', '3'),
  event('m2', { eventType: 'agent.failed', agentId: 'a', model: 'model-2' }),
];

it('reads what an agent reported and did across missions', () => {
  const history = buildAgentHistory('a', events)!;
  expect(history.reported).toMatchObject({ name: 'Ada', role: 'Writer', model: 'model-2' });
  expect(history).toMatchObject({ state: 'failed', lastMissionId: 'm2', eventCount: 10 });
  expect(history.totals).toMatchObject({
    sent: 1,
    received: 2,
    handoffsGiven: 1,
    handoffsReceived: 1,
    toolCalls: 3,
    toolFailures: 1,
    retries: 1,
    failures: 1,
    inputTokens: 5,
    outputTokens: null,
    costUsd: null,
  });
  expect(history.tools).toEqual([{ name: 'search', calls: 3, failures: 1, durationMs: 50 }]);
  expect(history.missions.map((m) => [m.missionId, m.state, m.toolCalls])).toEqual([
    ['m2', 'failed', 1],
    ['m1', 'working', 2],
  ]);
  expect(history.errors.map((e) => [e.missionId, e.text, e.toolName])).toEqual([
    ['m2', 'No details reported', null],
    ['m1', 'boom', 'search'],
  ]);
});

it('tells apart who it writes to, who answers and who hands it work', () => {
  const { peers } = buildAgentHistory('a', events)!;
  expect(peers.find((p) => p.agentId === 'b')).toMatchObject({
    sent: 1,
    received: 2,
    answers: 1,
    handoffsGiven: 0,
    missions: 1,
  });
  expect(peers.find((p) => p.agentId === 'c')).toMatchObject({
    handoffsReceived: 1,
    handoffsGiven: 1,
    answers: 0,
    missions: 2,
  });
});

it('knows a tool is running only until the agent ends', () => {
  expect(buildAgentHistory('a', events.slice(0, 6))!.activeTool).toBe('search');
  expect(buildAgentHistory('a', events)!.activeTool).toBeNull();
});

it('has nothing to say about an agent that only received messages', () => {
  expect(buildAgentHistory('b', [say('m1', 'a', 'b')])).toBeNull();
  expect(buildAgentHistory('nobody', events)).toBeNull();
});
