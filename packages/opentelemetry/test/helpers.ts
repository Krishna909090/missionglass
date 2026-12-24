import type { MissionglassEvent } from '@missionglass/event-protocol';
import type { Span, Value } from '../src/decode';
import { Traces } from '../src/index';

const TRACE = 'a'.repeat(32);
const START = Date.parse('2026-12-24T10:00:00Z');

/** A span that only needs a name, its place in time (in seconds) and what is special about it. */
export function span(
  id: number,
  parent: number | null,
  [from, to]: [number, number],
  attributes: Record<string, Value> = {},
  more: Partial<Span> = {},
): Span {
  const hex = (n: number) => n.toString(16).padStart(16, '0');
  return {
    traceId: TRACE,
    spanId: hex(id),
    parentId: parent === null ? null : hex(parent),
    remoteParent: false,
    name: 'step',
    scope: 'test',
    service: null,
    start: START + from * 1000,
    end: START + to * 1000,
    attributes: new Map(Object.entries(attributes)),
    events: [],
    failed: false,
    statusMessage: '',
    ...more,
  };
}

export const agent = (name: string, more: Record<string, Value> = {}) => ({
  'gen_ai.operation.name': 'invoke_agent',
  'gen_ai.agent.name': name,
  ...more,
});
export const texts = (role: string, ...said: string[]) =>
  JSON.stringify(said.map((content) => ({ role, parts: [{ type: 'text', content }] })));
export const chat = (asked: string, answered: string, more: Record<string, Value> = {}) => ({
  'gen_ai.operation.name': 'chat',
  'gen_ai.input.messages': texts('user', asked),
  'gen_ai.output.messages': texts('assistant', answered),
  ...more,
});
export const tool = (name: string, input?: Value, output?: Value) => ({
  'gen_ai.operation.name': 'execute_tool',
  'gen_ai.tool.name': name,
  ...(input !== undefined && { 'gen_ai.tool.call.arguments': input }),
  ...(output !== undefined && { 'gen_ai.tool.call.result': output }),
});

/** Translates batches of spans that arrive with a pause between them. */
export function translate(batches: Span[][], quoteGoal = true): MissionglassEvent[] {
  const traces = new Traces();
  return batches.flatMap((batch, i) => {
    traces.add('project', batch, quoteGoal, i * 1000);
    return traces.read(i * 1000 + 500).flatMap((news) => news.events);
  });
}

/** Who said what to whom, and what the agents used. */
export function story(events: MissionglassEvent[]) {
  const names = new Map(events.map((e) => [e.agentId, e.payload?.agentName ?? '']));
  for (const { agentId, payload } of events)
    if (payload?.agentName) names.set(agentId, payload.agentName);
  const name = (id: string | undefined) => names.get(id) || id;
  return events.flatMap(({ eventType, agentId, receiverAgentId, payload }) => {
    const text = payload?.message ?? (payload?.withheld ? '(withheld)' : '(no text)');
    if (eventType === 'agent.message.sent')
      return `${name(agentId)} → ${name(receiverAgentId)}: ${text}`;
    if (eventType === 'agent.handoff')
      return `${name(agentId)} hands over to ${name(receiverAgentId)}`;
    if (eventType === 'agent.tool.called') return `${name(agentId)} uses ${payload?.toolName}`;
    if (eventType === 'agent.failed') return `${name(agentId)} fails: ${payload?.error?.message}`;
    if (eventType === 'mission.completed' || eventType === 'mission.failed') return eventType;
    return [];
  });
}
