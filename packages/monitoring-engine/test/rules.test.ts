import { describe, expect, it } from 'vitest';
import type { MissionglassEvent, StoredEvent } from '@missionglass/event-protocol';
import { DEFAULT_SETTINGS } from '@missionglass/shared';
import { evaluateEvents, evaluateTime } from '../src/index';

const config = DEFAULT_SETTINGS.monitor;
const START = Date.parse('2026-01-01T00:00:00Z');

type Input = Partial<MissionglassEvent> &
  Pick<MissionglassEvent, 'eventType'> & { second?: number };
const timeline = (inputs: Input[]): StoredEvent[] =>
  inputs.map(({ second, ...input }, i) => {
    const at = new Date(START + (second ?? i) * 1000).toISOString();
    return {
      schemaVersion: '1.0',
      eventId: `e${i}`,
      projectId: 'p',
      missionId: 'm',
      occurredAt: at,
      receivedAt: at,
      seq: i,
      ...input,
    };
  });
const rules = (inputs: Input[], agents: { id: string; name: string }[] = []) =>
  evaluateEvents(timeline(inputs), config, agents);

const message = (fingerprint: string, second?: number): Input => ({
  eventType: 'agent.message.sent',
  agentId: 'a',
  receiverAgentId: 'b',
  payload: { fingerprint },
  ...(second !== undefined && { second }),
});
const call = (attempt: number, fingerprint = 'f'): Input => ({
  eventType: 'agent.tool.called',
  agentId: 'a',
  payload: { toolName: 't', attempt, fingerprint },
});
const result = (ok: boolean): Input => ({
  eventType: 'agent.tool.completed',
  agentId: 'a',
  payload: { toolName: 't', ...(!ok && { error: { message: 'boom' } }) },
});
const handoffs = (path: string): Input[] =>
  [...path]
    .slice(1)
    .map((to, i) => ({ eventType: 'agent.handoff', agentId: path[i]!, receiverAgentId: to }));

describe('event rules', () => {
  it('reports a repeated message with its evidence', () => {
    const alerts = rules([message('x'), message('y'), message('x'), message('x')]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ rule: 'repeated_message', evidence: ['e0', 'e2', 'e3'] });
  });
  const tool = (type: 'called' | 'completed', code?: string, toolName = 't'): Input => ({
    eventType: `agent.tool.${type}`,
    agentId: 'a',
    payload: { toolName, ...(code && { error: { code, message: 'boom' } }) },
  });
  const answer: Input = {
    eventType: 'agent.message.sent',
    agentId: 'a',
    receiverAgentId: 'user',
    payload: {},
  };
  const done: Input = { eventType: 'agent.completed', agentId: 'a' };
  it('reports a tool that does not exist once per tool', () => {
    const missing = [tool('called'), tool('completed', 'unknown_tool')];
    const alerts = rules([...missing, ...missing, answer, done], [{ id: 'a', name: 'Solo' }]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      rule: 'unknown_tool',
      title: 'Solo tried to use t, which does not exist',
      evidence: ['e1', 'e3'],
    });
  });
  it('asks to check an answer that follows a failed step', () => {
    const alerts = rules([tool('called'), tool('completed', 'E'), answer, done]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ rule: 'answered_after_failure', evidence: ['e1', 'e2'] });
    // Without a user in the mission, finishing counts as the answer.
    expect(rules([tool('called'), tool('completed', 'E'), done])).toHaveLength(1);
  });
  it('counts a failure beside a tool that worked at the same time', () =>
    expect(
      rules([
        tool('called'),
        tool('called', undefined, 'u'),
        tool('completed', 'E'),
        tool('completed', undefined, 'u'),
        answer,
      ]),
    ).toHaveLength(1));
  it('says nothing if the agent did more after the failure, asked another agent, or failed', () => {
    const failed = [tool('called'), tool('completed', 'E')];
    expect(rules([...failed, tool('called'), tool('completed'), answer, done])).toEqual([]);
    expect(rules([...failed, { ...answer, receiverAgentId: 'b' }])).toEqual([]);
    const ended = rules([...failed, done, { eventType: 'mission.failed' }]);
    expect(ended.map((a) => a.rule)).toEqual(['mission_failed']);
  });
  it('ignores repeats that are spread out', () =>
    expect(rules([message('x', 0), message('x', 700), message('x', 1400)])).toEqual([]));
  it('ignores messages without a fingerprint', () => {
    const plain = { ...message('x'), payload: {} };
    expect(rules([plain, plain, plain])).toEqual([]);
  });

  it('reports equal tool calls, but not declared retries', () => {
    expect(rules([call(1), call(1), call(1)]).map((a) => a.rule)).toEqual(['repeated_tool_call']);
    expect(rules([call(1), call(2), call(3)])).toEqual([]);
    expect(rules([call(1), call(2), call(3), call(4)]).map((a) => a.rule)).toEqual([
      'excessive_retries',
    ]);
  });

  it('counts only consecutive tool failures', () => {
    expect(rules([result(false), result(false), result(true), result(false)])).toEqual([]);
    expect(rules([result(false), result(false), result(false), result(true)])[0]).toMatchObject({
      rule: 'repeated_tool_failure',
      evidence: ['e0', 'e1', 'e2'],
    });
  });

  it('reports circular handoffs once per group of agents', () => {
    expect(rules(handoffs('abca'))).toEqual([]);
    expect(rules(handoffs('abab')).map((a) => a.rule)).toEqual([]);
    expect(rules(handoffs('ababa')).map((a) => a.rule)).toEqual(['circular_handoff']);
    const long = rules(handoffs('abcabcabca'));
    expect(long).toHaveLength(1);
    expect(long[0]!.explanation).toContain('→');
  });
  it('does not report a long chain', () => expect(rules(handoffs('abcdefgh'))).toEqual([]));

  it('reports failures', () =>
    expect(
      rules([{ eventType: 'agent.failed', agentId: 'a', payload: { error: { code: 'X' } } }])[0],
    ).toMatchObject({
      rule: 'agent_failed',
      evidence: ['e0'],
    }));

  it('names agents the way the app shows them', () => {
    const agents = [
      { id: 'a', name: 'Ana' },
      { id: 'b', name: 'Bo' },
    ];
    const text = (inputs: Input[], known = agents) =>
      rules(inputs, known).map((a) => `${a.title}. ${a.explanation}`)[0];
    const same = [message('x'), message('x'), message('x')];
    expect(text(same)).toContain('Ana keeps sending Bo the same message');
    expect(text([call(1), call(1), call(1)])).toContain('Ana keeps calling t');
    expect(text([result(false), result(false), result(false)])).toContain('in a row for Ana');
    expect(text([call(1), call(2), call(3), call(4)])).toContain('Ana reached attempt 4');
    expect(text(handoffs('ababa'))).toMatch(/between Ana, Bo\..* Ana → Bo → Ana /);
    expect(text([{ eventType: 'agent.failed', agentId: 'a' }])).toContain('Ana reported a failure');
    // The same alert must be found again after an agent is renamed.
    expect(rules(same, agents)[0]!.dedupeKey).toBe(rules(same)[0]!.dedupeKey);
  });
  it('adds the id when agents share a name, and uses it alone when there is no name', () => {
    const same = [message('x'), message('x'), message('x')];
    const twins = [
      { id: 'a', name: 'Worker' },
      { id: 'b', name: 'Worker' },
    ];
    expect(rules(same, twins)[0]!.title).toBe(
      'Worker (a) keeps sending Worker (b) the same message',
    );
    expect(rules(same)[0]!.title).toBe('a keeps sending b the same message');
  });
});

describe('time rules', () => {
  const mission = {
    startedAt: new Date(START).toISOString(),
    lastReceivedAt: new Date(START).toISOString(),
    agents: [
      {
        id: 'a',
        name: 'A',
        state: 'working' as const,
        lastEventAt: new Date(START).toISOString(),
        lastEventId: 'e9',
      },
    ],
  };
  const after = (seconds: number, m = mission) =>
    evaluateTime(m, config, START + seconds * 1000).map((a) => a.rule);

  it('reports a stall after the limit', () => {
    expect(after(119)).toEqual([]);
    expect(after(120)).toEqual(['stalled']);
    const [stall] = evaluateTime(mission, config, START + 130_000);
    expect(stall!.evidence).toEqual(['e9']);
    expect(stall!.explanation).toContain('came from A, whose');
  });
  it('does not call a paused mission stalled', () =>
    expect(
      after(200, { ...mission, agents: [{ ...mission.agents[0]!, state: 'paused' as never }] }),
    ).toEqual([]));
  it('reports a timeout', () => expect(after(3600)).toEqual(['stalled', 'mission_timeout']));
});
