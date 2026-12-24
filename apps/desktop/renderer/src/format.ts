import {
  INTERRUPTED,
  type MissionglassEvent,
  type ContentField,
  type StoredEvent,
} from '@missionglass/event-protocol/core';
import { isNote } from '@missionglass/mission-model';
import type { MissionSummary } from '@missionglass/shared';

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const whole = new Intl.NumberFormat();

export const NOT_REPORTED = 'Not reported';
export const formatClock = (iso: string) => clock.format(new Date(iso));
export const formatFull = (iso: string) => full.format(new Date(iso));
export const formatDay = (iso: string) => day.format(new Date(iso));
export const formatCount = (n: number) => whole.format(n);
export const plural = (n: number, one: string, many = `${one}s`) =>
  `${whole.format(n)} ${n === 1 ? one : many}`;

/** The middle value, or the average of the two middle ones. */
export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min ${Math.floor((ms % 60_000) / 1000)} s`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`;
}

export function formatAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return formatDay(iso);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const missionTitle = (mission: MissionSummary) => mission.name ?? mission.goal ?? mission.id;

const FIELD_NAMES: Record<ContentField, string> = {
  message: 'Message text',
  toolInput: 'Tool input',
  toolOutput: 'Tool output',
};
export const fieldName = (field: ContentField) => FIELD_NAMES[field];

export type EventKind = 'message' | 'tool' | 'state' | 'mission';
export function eventKind(event: MissionglassEvent): EventKind {
  if (event.eventType.startsWith('mission.')) return 'mission';
  if (event.eventType.startsWith('agent.message.') || event.eventType === 'agent.handoff')
    return 'message';
  if (isNote(event)) return 'message';
  return event.eventType.startsWith('agent.tool.') ? 'tool' : 'state';
}
export const isError = (event: MissionglassEvent) =>
  event.payload?.error !== undefined ||
  event.eventType === 'agent.failed' ||
  event.eventType === 'mission.failed';

/** One plain sentence about an event, built only from what the event says. */
export function describeEvent(event: StoredEvent, nameOf: (id: string) => string): string {
  const who = event.agentId ? nameOf(event.agentId) : '';
  const other = event.receiverAgentId ? nameOf(event.receiverAgentId) : '';
  const { payload } = event;
  switch (event.eventType) {
    case 'mission.started':
      return 'Mission started';
    case 'mission.completed':
      return payload?.error?.code === INTERRUPTED ? 'Mission stopped' : 'Mission completed';
    case 'mission.failed':
      return 'Mission failed';
    case 'agent.registered':
      return `${who} registered`;
    case 'agent.started':
      return `${who} started`;
    case 'agent.completed':
      return `${who} completed`;
    case 'agent.failed':
      return `${who} failed`;
    case 'agent.paused':
      return `${who} paused`;
    case 'agent.resumed':
      return `${who} resumed`;
    case 'agent.status.changed':
      return isNote(event) ? `${who} wrote a note` : `${who} is now ${payload?.status}`;
    case 'agent.message.sent':
      return `${who} wrote to ${other}`;
    case 'agent.message.received':
      return `${who} received a message from ${other}`;
    case 'agent.handoff':
      return `${who} handed work to ${other}`;
    case 'agent.tool.called':
      return `${who} called ${payload?.toolName}${(payload?.attempt ?? 1) > 1 ? ` (attempt ${payload?.attempt})` : ''}`;
    case 'agent.tool.completed':
      return `${payload?.toolName} ${payload?.error ? 'failed' : 'finished'} for ${who}`;
  }
}

export function eventDetail(event: StoredEvent): string {
  const { payload } = event;
  if (payload?.error) return payload.error.message ?? payload.error.code ?? '';
  if (payload?.message) return payload.message;
  if (payload?.goal) return payload.goal;
  const content = payload?.toolInput ?? payload?.toolOutput;
  if (content !== undefined) return shortForm(content);
  return payload?.role ?? '';
}

/** A command or the name of a file says more in one line than all the data around it. */
function shortForm(content: unknown): string {
  if (typeof content === 'string') return content;
  const { command, file_path } = (content ?? {}) as Record<string, unknown>;
  const name = command ?? file_path;
  return typeof name === 'string' ? name : JSON.stringify(content);
}
