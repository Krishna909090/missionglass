import type { AgentState } from '@missionglass/event-protocol/core';
import type { MissionStatus } from '@missionglass/mission-model';

/** How a character appears. It follows from what the events say and is never stored or sent. */
export type Look =
  | 'absent'
  | 'starting'
  | 'working'
  | 'tool'
  | 'thinking'
  | 'talking'
  | 'waiting'
  | 'resting'
  | 'blocked'
  | 'failed'
  | 'done'
  | 'stopped'
  | 'quiet'
  | 'unknown';

export interface Execution {
  /** The last state that the agent reported. null when it has not sent an event yet. */
  state: AgentState | null;
  missionStatus: MissionStatus | null;
  /** A tool call that has begun and not ended. */
  tool: string | null;
  /** The mission is running, but nothing has arrived for as long as the project's stall limit. */
  quiet: boolean;
}

const LOOKS: Record<AgentState, Look> = {
  starting: 'starting',
  working: 'working',
  thinking: 'thinking',
  communicating: 'talking',
  waiting: 'waiting',
  idle: 'resting',
  paused: 'blocked',
  completed: 'done',
  failed: 'failed',
  unknown: 'unknown',
};

export function lookOf({ state, missionStatus, tool, quiet }: Execution): Look {
  if (state === null) return 'absent';
  // An ending that the agent reported itself says more than how its mission ended.
  if (state === 'completed' || state === 'failed') return LOOKS[state];
  if (missionStatus === 'stopped') return 'stopped';
  if (missionStatus !== 'running') return 'resting';
  // A paused agent waits for a person, so its silence is no news.
  if (state === 'paused') return 'blocked';
  if (quiet) return 'quiet';
  if (state === 'working' && tool) return 'tool';
  return LOOKS[state];
}

/** The word next to a character. */
export const LOOK_LABELS: Record<Look, string> = {
  absent: 'Not seen yet',
  starting: 'Starting',
  working: 'Working',
  tool: 'Using a tool',
  thinking: 'Thinking',
  talking: 'Communicating',
  waiting: 'Waiting',
  resting: 'Idle',
  blocked: 'Paused',
  failed: 'Failed',
  done: 'Completed',
  stopped: 'Stopped',
  quiet: 'No signal',
  unknown: 'Unknown',
};

/** The state whose colour the app already uses for this look. */
export const LOOK_TONES: Record<Look, AgentState | 'stopped'> = {
  absent: 'unknown',
  starting: 'starting',
  working: 'working',
  tool: 'working',
  thinking: 'thinking',
  talking: 'communicating',
  waiting: 'waiting',
  resting: 'idle',
  blocked: 'waiting',
  failed: 'failed',
  done: 'completed',
  stopped: 'stopped',
  quiet: 'unknown',
  unknown: 'unknown',
};

const ACTIVE = new Set<Look>(['starting', 'working', 'tool', 'thinking', 'talking']);
export const isActive = (look: Look) => ACTIVE.has(look);

/** Nothing is expected of these agents for now, so they may take a break. */
export const isFree = (look: Look) => look === 'resting' || look === 'done';

/** The light of a room. It says how the agents in it are doing, and is off when nobody works there. */
export type Mood = 'off' | 'active' | 'done' | 'alarm';
export function moodOf(looks: readonly Look[]): Mood {
  if (looks.includes('failed')) return 'alarm';
  if (looks.some(isActive)) return 'active';
  // Somebody who still waits will go on, so the work of this room is not finished.
  if (looks.includes('done') && !looks.includes('waiting') && !looks.includes('blocked'))
    return 'done';
  return 'off';
}
export function moodOfMission(status: MissionStatus | null): Mood {
  if (status === 'running') return 'active';
  if (status === 'failed') return 'alarm';
  return status === 'completed' ? 'done' : 'off';
}
