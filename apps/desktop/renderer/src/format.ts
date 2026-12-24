import {
  INTERRUPTED,
  type MissionglassEvent,
  type ContentField,
  type StoredEvent,
  USER_ID,
} from '@missionglass/event-protocol/core';
import { isNote } from '@missionglass/mission-model';
import type { MissionSummary, Project } from '@missionglass/shared';
import { plainText } from './markdown';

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

/** What sets projects with the same name apart is when they were used. */
export function projectLabel(project: Project, all: readonly Project[], now: number): string {
  if (project.isDemo) return `${project.name} (simulated)`;
  if (all.filter(({ name }) => name === project.name).length < 2) return project.name;
  return `${project.name}, ${
    project.lastEventAt
      ? `used ${formatAgo(project.lastEventAt, now)}`
      : `not used, made ${formatAgo(project.createdAt, now)}`
  }`;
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

/** What a person wrote is shown as it is. Agents write Markdown. */
export const isMarkdown = (event: MissionglassEvent) => event.agentId !== USER_ID;
/** The message for places without room for its layout. */
export function messageLine(event: MissionglassEvent): string | undefined {
  const message = event.payload?.message;
  return message !== undefined && isMarkdown(event) ? plainText(message) : message;
}

export function eventDetail(event: StoredEvent): string {
  const { payload } = event;
  if (payload?.error) return payload.error.message ?? payload.error.code ?? '';
  if (payload?.message) return messageLine(event)!;
  if (payload?.goal) return payload.goal;
  const content = payload?.toolInput ?? payload?.toolOutput;
  if (content !== undefined) return shortForm(content);
  return payload?.role ?? '';
}

/** A command or the name of a file says more in one line than all the data around it. */
function shortForm(content: unknown): string {
  if (typeof content === 'string') return content;
  const { command, file_path, filePath } = (content ?? {}) as Record<string, unknown>;
  const name = command ?? file_path ?? filePath;
  return typeof name === 'string' ? name : JSON.stringify(content);
}

const MOST_LINES = 8;
/** How many of them come from the end. That is where most programs say how it went. */
const LAST_LINES = 5;
const COLOURS = /\u001b\[[\d;]*m/g;

function shortened(text: string): string {
  const lines = text.replace(COLOURS, '').replace(/\s+$/, '').split(/\r?\n/);
  const left = lines.length - MOST_LINES;
  // A line that says how much is missing takes as much room as the missing line.
  if (left <= 1) return lines.join('\n');
  return [
    ...lines.slice(0, MOST_LINES - LAST_LINES),
    `… ${plural(left, 'more line')} …`,
    ...lines.slice(-LAST_LINES),
  ].join('\n');
}

/**
 * The command that was run, what it printed, or which lines a tool changed. This is what people look
 * for in the steps of a coding agent, so it is shown in the list itself. `call` is where the step began.
 */
export function eventLines(event: StoredEvent, call: StoredEvent | undefined): string | null {
  const { payload } = event;
  const command = textOf(call, 'command');
  if (event.eventType === 'agent.tool.called') return command && shortened(command);
  if (event.eventType !== 'agent.tool.completed') return null;
  if (!command && !textOf(call, 'old_string') && !textOf(call, 'content')) return null;
  const printed = payload?.error ? payload.error.message : payload?.toolOutput;
  return typeof printed === 'string' && printed.trim() ? shortened(printed) : null;
}

/** What stands next to the name of a step whose lines are shown below it. */
export const eventReason = (event: StoredEvent): string =>
  event.eventType === 'agent.tool.called' ? (textOf(event, 'description') ?? '') : '';

function textOf(call: StoredEvent | undefined, name: string): string | null {
  const input = call?.payload?.toolInput;
  if (typeof input !== 'object' || input === null) return null;
  const value = (input as Record<string, unknown>)[name];
  return typeof value === 'string' && value.trim() ? value : null;
}
