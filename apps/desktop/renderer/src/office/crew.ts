import type { AgentState, StoredEvent } from '@missionglass/event-protocol/core';
import {
  messageDirection,
  onlyAgents,
  stateFromEvent,
  type AgentView,
  type MissionStatus,
  type MissionView,
} from '@missionglass/mission-model';
import type {
  AgentAvatar,
  AgentListing,
  Alert,
  AvatarColor,
  MissionSummary,
} from '@missionglass/shared';
import { describeEvent, missionTitle, plural } from '../format';
import { suggestAvatar } from '../workforce/avatars';
import { assignRoom, roomName, ROOMS, type Assignment, type RoomId } from './departments';
import { isActive, LOOK_LABELS, lookOf, moodOf, moodOfMission, type Look, type Mood } from './look';

/** The events of one mission and what they add up to. */
export interface MissionFeed {
  events: readonly StoredEvent[];
  view: MissionView;
  /** The mission is too long to read whole, so counts cover its newest part only. */
  partial: boolean;
}

/** One agent in the office. Everything here comes from its events or its profile. */
export interface CrewMember {
  id: string;
  name: string;
  role: string | null;
  color: AvatarColor;
  assignment: Assignment;
  state: AgentState | null;
  look: Look;
  /** The mission in which the agent was seen last. */
  missionId: string | null;
  missionName: string | null;
  missionStatus: MissionStatus | null;
  goal: string | null;
  framework: string | null;
  provider: string | null;
  model: string | null;
  tool: string | null;
  activity: string;
  lastEventAt: string | null;
  /** Open alerts about this agent in that mission. */
  alerts: Alert[];
}

export interface CrewSources {
  agents: readonly AgentListing[];
  missions: readonly MissionSummary[];
  feeds: Readonly<Record<string, MissionFeed>>;
  alerts: readonly Alert[];
  /** The missions of `silentMissions`. */
  silent: ReadonlySet<string>;
}

/**
 * Missions that should be running and have sent nothing for as long as the project allows. A program
 * that crashed looks the same as one that takes its time, so nobody in it may seem to be at work.
 */
export const silentMissions = (
  missions: readonly MissionSummary[],
  now: number,
  stallSeconds: number,
): string[] =>
  missions
    .filter((m) => m.status === 'running' && now - Date.parse(m.lastEventAt) >= stallSeconds * 1000)
    .map((m) => m.id);

/** A mission that never said it was over, and has said nothing else for this long, is over. */
const GIVEN_UP = 60 * 60_000;
/** The agents of a mission that has ended stay for this long, so that nobody leaves at its last word. */
const LEAVES_AFTER = 2 * 60_000;
/** The missions that run now, then those that have just ended, or else the newest one. */
export function currentMissions(
  missions: readonly MissionSummary[],
  now: number,
): MissionSummary[] {
  const newest = [...missions].sort((a, b) => b.lastEventAt.localeCompare(a.lastEventAt));
  const isRecent = (m: MissionSummary, time: number) => now - Date.parse(m.lastEventAt) < time;
  const running = newest.filter((m) => m.status === 'running' && isRecent(m, GIVEN_UP));
  const ended = newest.filter((m) => m.status !== 'running' && isRecent(m, LEAVES_AFTER));
  return running.length + ended.length > 0 ? [...running, ...ended] : newest.slice(0, 1);
}

/**
 * Who is in the office: everyone who takes part in a current mission. A project remembers every agent
 * it has ever seen, and the building would only grow with them. Before the first mission there are
 * only profiles, and they all have a desk.
 */
export function onDuty(
  members: readonly CrewMember[],
  current: readonly string[],
  feeds: CrewSources['feeds'],
): CrewMember[] {
  if (current.length === 0) return [...members];
  const seen = new Set(current.flatMap((id) => feeds[id]?.view.agents.map((a) => a.id) ?? []));
  return members.filter(
    ({ id, missionId }) => seen.has(id) || (missionId !== null && current.includes(missionId)),
  );
}

/** Where an agent was seen last, according to the events that are here. */
interface Sighting {
  missionId: string;
  feed: MissionFeed;
  view: AgentView;
}
function latestSightings(feeds: CrewSources['feeds']): Map<string, Sighting> {
  const latest = new Map<string, Sighting>();
  for (const [missionId, feed] of Object.entries(feeds))
    for (const view of onlyAgents(feed.view.agents)) {
      const known = latest.get(view.id);
      if (!known || Date.parse(view.lastSeenAt) > Date.parse(known.view.lastSeenAt))
        latest.set(view.id, { missionId, feed, view });
    }
  return latest;
}

/** The names that people read: the one from the profile, or else the one that was reported. */
export function namesOf(
  agents: readonly AgentListing[],
  feeds: CrewSources['feeds'],
): Map<string, string> {
  const names = new Map<string, string>();
  for (const { view } of Object.values(feeds)) for (const a of view.agents) names.set(a.id, a.name);
  for (const { agentId, identity, seen } of agents) {
    const name = identity?.name ?? names.get(agentId) ?? seen?.reportedName;
    if (name) names.set(agentId, name);
  }
  return names;
}

export function buildCrew(sources: CrewSources): CrewMember[] {
  const { missions, feeds, alerts, silent } = sources;
  const names = namesOf(sources.agents, feeds);
  const nameOf = (id: string) => names.get(id) ?? id;
  const sightings = latestSightings(feeds);
  const listed = new Map(sources.agents.map((a) => [a.agentId, a]));
  // The list of agents follows a moment later than their events do.
  return [...new Set([...listed.keys(), ...sightings.keys()])]
    .map((id): CrewMember => {
      const { identity = null, seen = null } = listed.get(id) ?? {};
      const found = sightings.get(id);
      const isNewer =
        found && (!seen || Date.parse(found.view.lastSeenAt) >= Date.parse(seen.lastEventAt));
      const missionId = (isNewer ? found.missionId : seen?.missionId) ?? null;
      const mission = missions.find((m) => m.id === missionId);
      const feed = missionId === null ? undefined : feeds[missionId];
      const view = feed?.view.agents.find((a) => a.id === id);
      const state = view?.state ?? seen?.state ?? null;
      const missionStatus =
        (view && feed?.view.status) ?? mission?.status ?? seen?.missionStatus ?? null;
      const quiet = missionId !== null && silent.has(missionId);
      const tool = view?.activeTool ?? null;
      const look = lookOf({ state, missionStatus, tool, quiet });
      const role = identity?.role || view?.role || null;
      const name = nameOf(id);
      const newest = feed?.events.findLast((e) => e.agentId === id);
      return {
        id,
        name,
        role,
        color: colorOf(identity?.avatar ?? suggestAvatar(id)),
        assignment: assignRoom({
          department: identity?.department ?? '',
          roles: [identity?.role, view?.role],
          names: [name, id],
        }),
        state,
        look,
        missionId,
        missionName: mission ? missionTitle(mission) : (seen?.missionName ?? null),
        missionStatus,
        goal: feed?.view.goal ?? mission?.goal ?? null,
        framework: view?.framework ?? (identity?.framework || null),
        provider: view?.provider ?? (identity?.provider || null),
        model: view?.model ?? (identity?.model || null),
        tool,
        activity:
          look === 'tool'
            ? `Running ${tool}`
            : newest
              ? describeEvent(newest, nameOf)
              : LOOK_LABELS[look],
        lastEventAt: view?.lastSeenAt ?? seen?.lastEventAt ?? null,
        alerts: alerts.filter(
          (a) => a.agentId === id && a.missionId === missionId && a.status === 'open',
        ),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** A picture has no colour of its own, so the agent gets the one its id stands for. */
const colorOf = (avatar: AgentAvatar): AvatarColor =>
  avatar.kind === 'generated' ? avatar.color : 'slate';

/** The missions whose events the office reads. `others` are those of agents who are off duty. */
export const MOST_FEEDS = 8;
export function missionsToFollow(
  current: readonly string[],
  others: readonly string[],
  selected: string | null,
): string[] {
  const followed = [...new Set([...current, ...others])].slice(0, MOST_FEEDS);
  return selected && !followed.includes(selected) ? [...followed, selected] : followed;
}

export const needsAttention = (m: CrewMember) =>
  m.look === 'failed' || m.look === 'blocked' || m.alerts.length > 0;

export type Presence = 'all' | 'active' | 'idle' | 'attention';
export interface CrewFilter {
  presence: Presence;
  room: RoomId | 'all';
  text: string;
}
export function matches(member: CrewMember, { presence, room, text }: CrewFilter): boolean {
  if (presence === 'active' && !isActive(member.look)) return false;
  if (presence === 'idle' && (isActive(member.look) || member.look === 'failed')) return false;
  if (presence === 'attention' && !needsAttention(member)) return false;
  if (room !== 'all' && member.assignment.room !== room) return false;
  const { id, name, role, assignment, tool, framework } = member;
  return [name, id, role, roomName(assignment.room), tool, framework]
    .join('\n')
    .toLowerCase()
    .includes(text.trim().toLowerCase());
}

/** What the agent was last asked to do, by another agent or by the person. */
export function lastRequest(feed: MissionFeed | undefined, id: string): StoredEvent | undefined {
  return feed?.events.findLast((e) => messageDirection(e)?.to === id);
}

/** A tool call and what came of it. Either half may be missing from the events that are here. */
export interface ToolRun {
  name: string;
  call: StoredEvent | null;
  result: StoredEvent | null;
}
/** Not every integration numbers its calls. Without a number, the oldest open call of that name ends. */
export function toolRuns(events: readonly StoredEvent[], agentId: string): ToolRun[] {
  const runs: ToolRun[] = [];
  for (const event of events) {
    if (event.agentId !== agentId) continue;
    const { toolCallId, toolName } = event.payload ?? {};
    const name = toolName ?? 'a tool';
    if (event.eventType === 'agent.tool.called') runs.push({ name, call: event, result: null });
    if (event.eventType !== 'agent.tool.completed') continue;
    const open = runs.find(
      (run) =>
        !run.result &&
        (toolCallId ? run.call?.payload?.toolCallId === toolCallId : run.name === name),
    );
    if (open) open.result = event;
    else runs.push({ name, call: null, result: event });
  }
  return runs;
}

/** What the display of a department says. */
export interface RoomReport {
  room: RoomId;
  mood: Mood;
  agents: number;
  active: number;
  calls: number;
  failures: number;
}
export function reportRooms(
  members: readonly CrewMember[],
  feeds: Readonly<Record<string, MissionFeed>>,
): RoomReport[] {
  return ROOMS.map(({ id }) => {
    const here = members.filter((m) => m.assignment.room === id);
    const views = here.flatMap(
      (m) => (m.missionId && feeds[m.missionId]?.view.agents.find((a) => a.id === m.id)) || [],
    );
    return {
      room: id,
      mood: moodOf(here.map((m) => m.look)),
      agents: here.length,
      active: here.filter((m) => isActive(m.look)).length,
      calls: views.reduce((sum, a) => sum + a.toolCalls, 0),
      failures: views.reduce((sum, a) => sum + a.toolFailures, 0),
    };
  });
}

/** What the screen in the mission room says. */
export interface MissionReport {
  title: string;
  status: string;
  mood: Mood;
  /** What everyone in this mission is doing. */
  looks: Look[];
  figures: string;
  /** Something that only a person can go on with. */
  note: string;
}
export function reportMission({
  id,
  title,
  status,
  view,
  running,
  members,
}: {
  id: string | undefined;
  title: string | undefined;
  status: MissionStatus | null;
  view: MissionView | null;
  running: number;
  members: readonly CrewMember[];
}): MissionReport {
  const looks = members.filter((m) => m.missionId === id && m.look !== 'absent').map((m) => m.look);
  const sum = (of: 'toolCalls' | 'toolFailures') =>
    view?.agents.reduce((total, agent) => total + agent[of], 0) ?? 0;
  const [calls, failures] = [sum('toolCalls'), sum('toolFailures')];
  const waiting = members.filter((m) => m.look === 'blocked').length;
  const newest = running > 1 ? `Newest of ${running} running missions` : 'Mission running';
  return {
    title: title ?? 'No mission yet',
    status: status === null ? 'Ready' : status === 'running' ? newest : `Mission ${status}`,
    mood: moodOfMission(status),
    looks,
    figures: [
      looks.length > 0 &&
        `${looks.filter((look) => look === 'done').length} of ${looks.length} finished`,
      calls > 0 && plural(calls, 'tool call'),
      failures > 0 && `${failures} failed`,
    ]
      .filter(Boolean)
      .join('  ·  '),
    note: waiting > 0 ? `${plural(waiting, 'agent')} waiting for you` : '',
  };
}

/** Everyone the agent has exchanged messages with in this mission. */
export function partnersOf(feed: MissionFeed | undefined, id: string): string[] {
  const partners = new Set<string>();
  for (const { from, to } of feed?.view.edges ?? []) {
    if (from === id) partners.add(to);
    if (to === id) partners.add(from);
  }
  return [...partners];
}

/** A stretch of time in which an agent reported one state. */
export interface Span {
  state: AgentState;
  from: number;
  to: number;
}
/** Read from the agent's own events, in the order in which things happened. */
export function stateSpans(events: readonly StoredEvent[], id: string, end: number): Span[] {
  const spans: Span[] = [];
  for (const event of events) {
    if (event.agentId !== id) continue;
    const state = stateFromEvent(event);
    const at = Date.parse(event.occurredAt);
    const last = spans.at(-1);
    if (last) last.to = at;
    if (state && state !== last?.state) spans.push({ state, from: at, to: at });
  }
  const last = spans.at(-1);
  if (last) last.to = Math.max(last.to, end);
  return spans;
}
