import type { MissionglassEvent, StoredEvent } from '@missionglass/event-protocol/core';
import { buildMissionView, byOccurrence } from '@missionglass/mission-model';
import type { AgentListing, MissionSummary } from '@missionglass/shared';
import { buildCrew, type CrewSources, type MissionFeed } from '../src/office/crew';

export const START = Date.parse('2026-12-30T10:00:00.000Z');
export const at = (seconds: number) => new Date(START + seconds * 1000).toISOString();

/** An event `seconds` after the start. Its number is its place in the order in which it was stored. */
export const event = (seconds: number, input: Partial<StoredEvent> = {}): StoredEvent => ({
  schemaVersion: '1.0',
  eventId: `e${seconds}`,
  eventType: 'agent.started',
  projectId: 'p',
  missionId: 'm',
  agentId: 'dev',
  occurredAt: at(seconds),
  receivedAt: at(seconds),
  seq: seconds,
  ...input,
});
export const from = (agentId: string, eventType: MissionglassEvent['eventType'], more = {}) => ({
  agentId,
  eventType,
  ...more,
});
/** What `useMissionEvents` makes of the events that arrive, in whatever order and however often. */
export const received = (events: readonly StoredEvent[]) =>
  [...new Map(events.map((e) => [e.seq, e])).values()].sort(byOccurrence);
export const feedOf = (...arrived: StoredEvent[]): MissionFeed => {
  const events = received(arrived);
  return { events, view: buildMissionView(events), partial: false };
};
export const mission = (more: Partial<MissionSummary> = {}): MissionSummary => ({
  projectId: 'p',
  id: 'm',
  name: 'Release',
  goal: 'Ship it',
  teamId: null,
  status: 'running',
  startedAt: at(0),
  endedAt: null,
  lastEventAt: at(1),
  eventCount: 1,
  agentCount: 1,
  openAlertCount: 0,
  ...more,
});
export const listing = (agentId: string, more: Partial<AgentListing> = {}): AgentListing => ({
  projectId: 'p',
  agentId,
  identity: null,
  seen: null,
  teamIds: [],
  ...more,
});
export const crew = (sources: Partial<CrewSources>) =>
  buildCrew({
    agents: [],
    missions: [mission()],
    feeds: {},
    alerts: [],
    silent: new Set(),
    ...sources,
  });
