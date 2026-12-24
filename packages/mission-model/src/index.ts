import {
  INTERRUPTED,
  USER_ID,
  type AgentState,
  type MissionglassEvent,
  type StoredEvent,
} from '@missionglass/event-protocol/core';

/** "stopped": a person ended it before it was done. */
export type MissionStatus = 'running' | 'completed' | 'failed' | 'stopped';

export interface AgentView {
  id: string;
  name: string;
  role: string | null;
  responsibility: string | null;
  provider: string | null;
  framework: string | null;
  model: string | null;
  /** The last state the agent's own events reported, not a guess about what it is doing now. */
  state: AgentState;
  firstSeenAt: string;
  lastSeenAt: string;
  sent: number;
  received: number;
  toolCalls: number;
  toolFailures: number;
  retries: number;
  /** null means the integration never reported it. */
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  toolDurationMs: number | null;
  lastError: string | null;
  /** A tool call that was reported as started and not yet as finished. */
  activeTool: string | null;
}

/** The agents without the person who asked, for everything that counts agents. */
export const onlyAgents = <T extends { id: string }>(agents: readonly T[]): T[] =>
  agents.filter((a) => a.id !== USER_ID);

/** Work between two handoffs. Nobody plans these: they are read from what happened. */
export interface MissionStage {
  /** Who the work was handed to. In the first stage, who acted first. */
  leads: string[];
  /** Everyone who did something in this stage, in order of appearance. */
  contributors: string[];
  /** Who acted, in order. Several events in a row by one agent are one turn. */
  turns: string[];
  startedAt: string;
  endedAt: string | null;
  /** The number of events up to and including the first of this stage. */
  position: number;
}

export interface EdgeView {
  id: string;
  from: string;
  to: string;
  messages: number;
  handoffs: number;
  lastSeq: number;
  lastAt: string;
}

export interface MissionView {
  goal: string | null;
  status: MissionStatus;
  startedAt: string | null;
  endedAt: string | null;
  firstEventAt: string | null;
  lastEventAt: string | null;
  agents: AgentView[];
  edges: EdgeView[];
  stages: MissionStage[];
  costSources: string[];
}

/** The agent state an event is evidence for, or null when it says nothing about state. */
export function stateFromEvent(event: MissionglassEvent): AgentState | null {
  switch (event.eventType) {
    case 'agent.registered':
      return 'starting';
    case 'agent.started':
    case 'agent.resumed':
    case 'agent.tool.called':
    case 'agent.tool.completed':
      return 'working';
    case 'agent.message.sent':
    case 'agent.message.received':
      return 'communicating';
    case 'agent.handoff':
      return 'waiting';
    case 'agent.status.changed':
      return (event.payload?.status as AgentState | undefined) ?? null;
    case 'agent.completed':
      return 'completed';
    case 'agent.failed':
      return 'failed';
    case 'agent.paused':
      return 'paused';
    default:
      return null;
  }
}

export function missionStatusFromEvent(event: MissionglassEvent): MissionStatus | null {
  if (event.eventType === 'mission.started') return 'running';
  if (event.eventType === 'mission.completed')
    return event.payload?.error?.code === INTERRUPTED ? 'stopped' : 'completed';
  if (event.eventType === 'mission.failed') return 'failed';
  return null;
}

/**
 * `agent.message.received` is the receiving agent's own report, so its sender is the other party.
 * Everything that draws "who spoke to whom" goes through here.
 */
export function messageDirection(event: MissionglassEvent): { from: string; to: string } | null {
  if (!event.agentId || !event.receiverAgentId) return null;
  if (event.eventType === 'agent.message.sent' || event.eventType === 'agent.handoff')
    return { from: event.agentId, to: event.receiverAgentId };
  return null;
}

/** What an agent says about its next step while it works. It is not sent to anyone, and is no answer. */
export const isNote = (event: MissionglassEvent) =>
  event.eventType === 'agent.status.changed' && event.payload?.message !== undefined;

/** Registering, finishing and receiving are not work on the mission. */
const isWork = (event: MissionglassEvent) =>
  event.eventType !== 'agent.registered' &&
  event.eventType !== 'agent.completed' &&
  event.eventType !== 'agent.message.received';

/** Orders by when things happened, falling back to arrival order for equal timestamps. */
export function byOccurrence(a: StoredEvent, b: StoredEvent): number {
  return Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.seq - b.seq;
}

const add = (total: number | null, value: number | undefined) =>
  value === undefined ? total : (total ?? 0) + value;

/** Rebuilds a mission purely from its events. Replay is this function over a prefix. */
export function buildMissionView(ordered: readonly StoredEvent[]): MissionView {
  const agents = new Map<string, AgentView>();
  const edges = new Map<string, EdgeView>();
  const costSources = new Set<string>();
  const view: MissionView = {
    goal: null,
    status: 'running',
    startedAt: null,
    endedAt: null,
    firstEventAt: ordered[0]?.occurredAt ?? null,
    lastEventAt: ordered.at(-1)?.occurredAt ?? null,
    agents: [],
    edges: [],
    stages: [],
    costSources: [],
  };
  const openCalls = new Map<string, { id: string | undefined; name: string }[]>();

  const agent = (id: string, at: string): AgentView => {
    let found = agents.get(id);
    if (!found) {
      found = {
        id,
        name: id,
        role: null,
        responsibility: null,
        provider: null,
        framework: null,
        model: null,
        state: 'unknown',
        firstSeenAt: at,
        lastSeenAt: at,
        sent: 0,
        received: 0,
        toolCalls: 0,
        toolFailures: 0,
        retries: 0,
        inputTokens: null,
        outputTokens: null,
        costUsd: null,
        toolDurationMs: null,
        lastError: null,
        activeTool: null,
      };
      agents.set(id, found);
    }
    return found;
  };

  const act = (id: string, at: string, position: number) => {
    if (id === USER_ID) return;
    let stage = view.stages.at(-1);
    if (!stage) {
      stage = {
        leads: [id],
        contributors: [],
        turns: [],
        startedAt: view.startedAt ?? at,
        endedAt: null,
        position,
      };
      view.stages.push(stage);
    }
    if (!stage.contributors.includes(id)) stage.contributors.push(id);
    if (stage.turns.at(-1) !== id) stage.turns.push(id);
  };
  const handOver = (from: string, to: string, at: string, position: number) => {
    if (from === USER_ID || to === USER_ID) return act(from, at, position);
    const open = view.stages.at(-1);
    // Handing work to several agents at once starts one stage with several leads.
    if (open && view.stages.length > 1 && open.turns.length === 0) {
      if (!open.leads.includes(to)) open.leads.push(to);
      return;
    }
    act(from, at, position);
    view.stages.at(-1)!.endedAt = at;
    view.stages.push({
      leads: [to],
      contributors: [],
      turns: [],
      startedAt: at,
      endedAt: null,
      position,
    });
  };

  for (const [index, event] of ordered.entries()) {
    const { payload } = event;
    const status = missionStatusFromEvent(event);
    if (status) {
      view.status = status;
      if (status === 'running') {
        view.startedAt = event.occurredAt;
        view.goal = payload?.goal ?? view.goal;
      }
      view.endedAt = status === 'running' ? null : event.occurredAt;
    }

    if (event.agentId) {
      const a = agent(event.agentId, event.occurredAt);
      a.lastSeenAt = event.occurredAt;
      a.state = stateFromEvent(event) ?? a.state;
      a.name = payload?.agentName ?? a.name;
      a.role = payload?.role ?? a.role;
      a.responsibility = payload?.responsibility ?? a.responsibility;
      a.provider = event.provider ?? a.provider;
      a.framework = event.framework ?? a.framework;
      a.model = event.model ?? a.model;
      a.inputTokens = add(a.inputTokens, payload?.usage?.inputTokens);
      a.outputTokens = add(a.outputTokens, payload?.usage?.outputTokens);
      a.costUsd = add(a.costUsd, payload?.usage?.costUsd);
      if (payload?.usage?.costSource) costSources.add(payload.usage.costSource);
      if (payload?.error) a.lastError = payload.error.message ?? payload.error.code ?? 'Error';
      const calls = openCalls.get(event.agentId) ?? [];
      openCalls.set(event.agentId, calls);
      if (event.eventType === 'agent.tool.called') {
        calls.push({ id: payload?.toolCallId, name: payload?.toolName ?? 'a tool' });
        a.toolCalls++;
        if ((payload?.attempt ?? 1) > 1) a.retries++;
      }
      if (event.eventType === 'agent.tool.completed') {
        if (payload?.error) a.toolFailures++;
        a.toolDurationMs = add(a.toolDurationMs, payload?.durationMs);
        const done = calls.findIndex((c) =>
          payload?.toolCallId ? c.id === payload.toolCallId : c.name === payload?.toolName,
        );
        if (done >= 0) calls.splice(done, 1);
      }
      if (event.eventType === 'agent.completed' || event.eventType === 'agent.failed')
        calls.length = 0;
      a.activeTool = calls.at(-1)?.name ?? null;

      if (event.eventType === 'agent.handoff' && event.receiverAgentId)
        handOver(event.agentId, event.receiverAgentId, event.occurredAt, index + 1);
      else if (isWork(event)) act(event.agentId, event.occurredAt, index + 1);
    }

    const direction = messageDirection(event);
    if (direction) {
      const { from, to } = direction;
      agent(from, event.occurredAt).sent++;
      agent(to, event.occurredAt).received++;
      const id = JSON.stringify([from, to]);
      const edge = edges.get(id) ?? {
        id,
        from,
        to,
        messages: 0,
        handoffs: 0,
        lastSeq: 0,
        lastAt: '',
      };
      if (event.eventType === 'agent.handoff') edge.handoffs++;
      else edge.messages++;
      edge.lastSeq = event.seq;
      edge.lastAt = event.occurredAt;
      edges.set(id, edge);
    }
  }
  const lastStage = view.stages.at(-1);
  if (lastStage) lastStage.endedAt = view.endedAt;
  if (view.endedAt) for (const a of agents.values()) a.activeTool = null;
  view.agents = [...agents.values()];
  view.edges = [...edges.values()];
  view.costSources = [...costSources];
  return view;
}

export * from './history';
