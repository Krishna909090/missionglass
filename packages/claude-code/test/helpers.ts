import { readFileSync } from 'node:fs';
import type { MissionglassEvent } from '@missionglass/event-protocol';
import { ClaudeCode, type Keeps } from '../src/index';

export const START = Date.parse('2026-12-24T10:00:00Z');
export const ALL: Keeps = { messageContent: true, toolOutputs: true };
type Body = Record<string, unknown>;

export const recording = (name: string): Body[] =>
  readFileSync(new URL(`./recordings/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Body);

/** Reads steps that happen one second after the other. */
export function translate(steps: Body[], keeps = ALL, claude = new ClaudeCode(() => false)) {
  return steps.flatMap((step, i) => claude.read('project', step, keeps, START + i * 1000));
}

/** The missions as a person would tell them, one line for each thing that happened. */
export function story(events: MissionglassEvent[]): string[] {
  const names = new Map(events.map((e) => [e.agentId ?? '', e.payload?.agentName]));
  for (const e of events) if (e.payload?.agentName) names.set(e.agentId!, e.payload.agentName);
  const name = (id = '') => names.get(id) ?? id;
  const ordered = events.toSorted((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  return ordered.flatMap(({ eventType, agentId, receiverAgentId, payload }) => {
    const { message, toolName, error, goal } = payload ?? {};
    const input = payload?.toolInput as Body | undefined;
    if (eventType === 'mission.started') return `# ${goal}`;
    if (eventType === 'agent.message.sent')
      return `${name(agentId)} → ${name(receiverAgentId)}: ${message ?? '(no text)'}`;
    if (eventType === 'agent.tool.called')
      return `${name(agentId)} uses ${toolName}: ${String(input?.command ?? input?.file_path ?? '')}`;
    if (eventType === 'agent.tool.completed')
      return error ? `${toolName} failed (${error.code}): ${error.message}` : [];
    if (eventType === 'agent.status.changed')
      return message ? `${name(agentId)} notes: ${message}` : [];
    if (eventType === 'agent.paused') return `${name(agentId)} paused: ${error?.message}`;
    return eventType.startsWith('mission.') ? `${eventType} ${error?.message ?? ''}`.trim() : [];
  });
}
