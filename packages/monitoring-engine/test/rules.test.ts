import { describe, expect, it } from 'vitest';
import type { AgentRadarEvent, StoredEvent } from '@agentradar/event-protocol';
import { DEFAULT_SETTINGS } from '@agentradar/shared';
import { evaluateEvents, evaluateTime } from '../src/index';

const config = DEFAULT_SETTINGS.monitor;
const START = Date.parse('2026-01-01T00:00:00Z');

type Input = Partial<AgentRadarEvent> & Pick<AgentRadarEvent, 'eventType'> & { second?: number };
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
const rules = (inputs: Input[]) => evaluateEvents(timeline(inputs), config);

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
    expect(evaluateTime(mission, config, START + 130_000)[0]!.evidence).toEqual(['e9']);
  });
  it('does not call a paused mission stalled', () =>
    expect(
      after(200, { ...mission, agents: [{ ...mission.agents[0]!, state: 'paused' as never }] }),
    ).toEqual([]));
  it('reports a timeout', () => expect(after(3600)).toEqual(['stalled', 'mission_timeout']));
});
