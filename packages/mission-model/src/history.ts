import type { AgentState, StoredEvent } from '@missionglass/event-protocol/core';
import { messageDirection, stateFromEvent } from './index';

/** What one agent did in one mission. */
export interface AgentMissionRecord {
  missionId: string;
  firstSeenAt: string;
  lastSeenAt: string;
  /** From its first to its last event in the mission. Not the time it spent working. */
  spanMs: number;
  /** The last state it reported in the mission. */
  state: AgentState;
  sent: number;
  received: number;
  handoffsGiven: number;
  handoffsReceived: number;
  toolCalls: number;
  toolFailures: number;
  errors: number;
}

export interface AgentToolUse {
  name: string;
  calls: number;
  failures: number;
  /** null means no call reported how long it took. */
  durationMs: number | null;
}

/** How the agent and one other agent worked together, over all missions that were read. */
export interface AgentPeer {
  agentId: string;
  sent: number;
  received: number;
  handoffsGiven: number;
  handoffsReceived: number;
  /** Times the other agent wrote back after this agent had written to it. */
  answers: number;
  missions: number;
  lastAt: string;
}

export interface AgentError {
  eventId: string;
  missionId: string;
  at: string;
  text: string;
  toolName: string | null;
}

/** Everything the events say about one agent. null always means "never reported", not zero. */
export interface AgentHistory {
  agentId: string;
  reported: {
    name: string | null;
    role: string | null;
    responsibility: string | null;
    provider: string | null;
    framework: string | null;
    model: string | null;
  };
  state: AgentState;
  lastSeenAt: string;
  lastMissionId: string;
  /** A tool call that was reported as started and not as finished, in the last mission. */
  activeTool: string | null;
  /** Newest first. */
  missions: AgentMissionRecord[];
  totals: {
    sent: number;
    received: number;
    handoffsGiven: number;
    handoffsReceived: number;
    toolCalls: number;
    toolFailures: number;
    retries: number;
    /** Times the agent itself reported that it failed. */
    failures: number;
    inputTokens: number | null;
    outputTokens: number | null;
    costUsd: number | null;
    costSources: string[];
  };
  /** Most used first. */
  tools: AgentToolUse[];
  /** Busiest first. */
  peers: AgentPeer[];
  /** Newest first, at most 50. */
  errors: AgentError[];
  /** Its own newest events, oldest first, at most 12. */
  recent: StoredEvent[];
  eventCount: number;
}

const MOST_ERRORS = 50;
const MOST_RECENT = 12;
const add = (total: number | null, value: number | undefined) =>
  value === undefined ? total : (total ?? 0) + value;

/**
 * Reads the history of one agent from the events it took part in, as sender or receiver, in the
 * order they happened. Returns null when the agent itself never sent an event.
 */
export function buildAgentHistory(
  agentId: string,
  ordered: readonly StoredEvent[],
): AgentHistory | null {
  const missions = new Map<string, AgentMissionRecord>();
  const tools = new Map<string, AgentToolUse>();
  const peers = new Map<string, AgentPeer & { seenIn: Set<string> }>();
  const errors: AgentError[] = [];
  const own: StoredEvent[] = [];
  /** Per mission: who this agent wrote to and has not heard back from. */
  const asked = new Map<string, Set<string>>();
  const openCalls = new Map<string, { id: string | undefined; name: string }[]>();
  const reported: AgentHistory['reported'] = {
    name: null,
    role: null,
    responsibility: null,
    provider: null,
    framework: null,
    model: null,
  };
  const totals: AgentHistory['totals'] = {
    sent: 0,
    received: 0,
    handoffsGiven: 0,
    handoffsReceived: 0,
    toolCalls: 0,
    toolFailures: 0,
    retries: 0,
    failures: 0,
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
    costSources: [],
  };

  const missionOf = (event: StoredEvent): AgentMissionRecord => {
    let record = missions.get(event.missionId);
    if (!record) {
      record = {
        missionId: event.missionId,
        firstSeenAt: event.occurredAt,
        lastSeenAt: event.occurredAt,
        spanMs: 0,
        state: 'unknown',
        sent: 0,
        received: 0,
        handoffsGiven: 0,
        handoffsReceived: 0,
        toolCalls: 0,
        toolFailures: 0,
        errors: 0,
      };
      missions.set(event.missionId, record);
    }
    return record;
  };
  const peerOf = (id: string, event: StoredEvent) => {
    let peer = peers.get(id);
    if (!peer) {
      peer = {
        agentId: id,
        sent: 0,
        received: 0,
        handoffsGiven: 0,
        handoffsReceived: 0,
        answers: 0,
        missions: 0,
        lastAt: event.occurredAt,
        seenIn: new Set(),
      };
      peers.set(id, peer);
    }
    peer.seenIn.add(event.missionId);
    peer.lastAt = event.occurredAt;
    return peer;
  };

  for (const event of ordered) {
    const { payload } = event;
    const direction = messageDirection(event);
    const handoff = event.eventType === 'agent.handoff';

    if (direction && direction.to === agentId && direction.from !== agentId) {
      // Something sent to this agent. It says nothing about what the agent itself did.
      const peer = peerOf(direction.from, event);
      const record = missions.get(event.missionId);
      if (handoff) {
        peer.handoffsReceived++;
        totals.handoffsReceived++;
        if (record) record.handoffsReceived++;
      } else {
        peer.received++;
        totals.received++;
        if (record) record.received++;
        const waiting = asked.get(event.missionId);
        if (waiting?.delete(direction.from)) peer.answers++;
      }
    }
    if (event.agentId !== agentId) continue;

    own.push(event);
    const record = missionOf(event);
    record.lastSeenAt = event.occurredAt;
    record.spanMs = Math.max(0, Date.parse(event.occurredAt) - Date.parse(record.firstSeenAt));
    record.state = stateFromEvent(event) ?? record.state;
    reported.name = payload?.agentName ?? reported.name;
    reported.role = payload?.role ?? reported.role;
    reported.responsibility = payload?.responsibility ?? reported.responsibility;
    reported.provider = event.provider ?? reported.provider;
    reported.framework = event.framework ?? reported.framework;
    reported.model = event.model ?? reported.model;
    totals.inputTokens = add(totals.inputTokens, payload?.usage?.inputTokens);
    totals.outputTokens = add(totals.outputTokens, payload?.usage?.outputTokens);
    totals.costUsd = add(totals.costUsd, payload?.usage?.costUsd);
    const source = payload?.usage?.costSource;
    if (source && !totals.costSources.includes(source)) totals.costSources.push(source);

    if (direction && direction.to !== agentId) {
      const peer = peerOf(direction.to, event);
      if (handoff) {
        peer.handoffsGiven++;
        totals.handoffsGiven++;
        record.handoffsGiven++;
      } else {
        peer.sent++;
        totals.sent++;
        record.sent++;
        const waiting = asked.get(event.missionId) ?? new Set<string>();
        asked.set(event.missionId, waiting.add(direction.to));
      }
    }

    const calls = openCalls.get(event.missionId) ?? [];
    openCalls.set(event.missionId, calls);
    const toolName = payload?.toolName ?? null;
    if (event.eventType === 'agent.tool.called' && toolName) {
      const tool = tools.get(toolName) ?? {
        name: toolName,
        calls: 0,
        failures: 0,
        durationMs: null,
      };
      tools.set(toolName, tool);
      tool.calls++;
      totals.toolCalls++;
      record.toolCalls++;
      if ((payload?.attempt ?? 1) > 1) totals.retries++;
      calls.push({ id: payload?.toolCallId, name: toolName });
    }
    if (event.eventType === 'agent.tool.completed' && toolName) {
      const tool = tools.get(toolName) ?? {
        name: toolName,
        calls: 0,
        failures: 0,
        durationMs: null,
      };
      tools.set(toolName, tool);
      tool.durationMs = add(tool.durationMs, payload?.durationMs);
      if (payload?.error) {
        tool.failures++;
        totals.toolFailures++;
        record.toolFailures++;
      }
      const done = calls.findIndex((call) =>
        payload?.toolCallId ? call.id === payload.toolCallId : call.name === toolName,
      );
      if (done >= 0) calls.splice(done, 1);
    }
    if (event.eventType === 'agent.completed' || event.eventType === 'agent.failed')
      calls.length = 0;
    if (event.eventType === 'agent.failed') totals.failures++;
    if (payload?.error || event.eventType === 'agent.failed') {
      record.errors++;
      errors.push({
        eventId: event.eventId,
        missionId: event.missionId,
        at: event.occurredAt,
        text: payload?.error?.message ?? payload?.error?.code ?? 'No details reported',
        toolName: event.eventType === 'agent.tool.completed' ? toolName : null,
      });
    }
  }

  const last = own.at(-1);
  if (!last) return null;
  const lastRecord = missions.get(last.missionId)!;
  return {
    agentId,
    reported,
    state: lastRecord.state,
    lastSeenAt: last.occurredAt,
    lastMissionId: last.missionId,
    activeTool: openCalls.get(last.missionId)?.at(-1)?.name ?? null,
    missions: [...missions.values()].reverse(),
    totals,
    tools: [...tools.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name)),
    peers: [...peers.values()]
      .map(({ seenIn, ...peer }) => ({ ...peer, missions: seenIn.size }))
      .sort(
        (a, b) =>
          b.sent +
          b.received +
          b.handoffsGiven +
          b.handoffsReceived -
          (a.sent + a.received + a.handoffsGiven + a.handoffsReceived),
      ),
    errors: errors.slice(-MOST_ERRORS).reverse(),
    recent: own.slice(-MOST_RECENT),
    eventCount: own.length,
  };
}
