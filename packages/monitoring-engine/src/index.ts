import { UNKNOWN_TOOL, USER_ID, type StoredEvent } from '@missionglass/event-protocol/core';
import type { AlertCandidate, MissionAgent, MonitorConfig } from '@missionglass/shared';

/** Evidence lists are capped so a runaway loop cannot grow an alert without bound. */
const MAX_EVIDENCE = 20;
const at = (event: StoredEvent) => Date.parse(event.occurredAt);
const ids = (events: StoredEvent[]) => events.slice(-MAX_EVIDENCE).map((e) => e.eventId);
const last = <T>(items: T[]) => items[items.length - 1]!;

function groupBy<T>(items: readonly T[], key: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** The densest run of events that fits in the window, or null if none reaches the threshold. */
function burst(events: StoredEvent[], threshold: number, windowMs: number): StoredEvent[] | null {
  let best: StoredEvent[] | null = null;
  let start = 0;
  for (let end = 0; end < events.length; end++) {
    while (at(events[end]!) - at(events[start]!) > windowMs) start++;
    const size = end - start + 1;
    if (size >= threshold && size >= (best?.length ?? 0)) best = events.slice(start, end + 1);
  }
  return best;
}

type NamedAgent = Pick<MissionAgent, 'id' | 'name'>;
type NameOf = (id: string | undefined) => string;

/** Alerts use the names people see in the app. Agents that share a name also show their id. */
function namesOf(agents: readonly NamedAgent[]): NameOf {
  const names = new Map(agents.map((a) => [a.id, a.name]));
  const uses = groupBy(agents, (a) => a.name);
  return (id = 'An agent') => {
    const name = names.get(id) ?? id;
    return (uses.get(name)?.length ?? 0) > 1 ? `${name} (${id})` : name;
  };
}

type Rule = (
  events: readonly StoredEvent[],
  config: MonitorConfig,
  nameOf: NameOf,
) => AlertCandidate[];

const repeatedMessages: Rule = (events, config, nameOf) => {
  const groups = groupBy(events, (e) =>
    e.eventType === 'agent.message.sent' && e.payload?.fingerprint
      ? JSON.stringify([e.agentId, e.receiverAgentId, e.payload.fingerprint])
      : null,
  );
  return [...groups].flatMap(([key, group]) => {
    const run = burst(group, config.repeatThreshold, config.repeatWindowSeconds * 1000);
    if (!run) return [];
    const { agentId, receiverAgentId } = run[0]!;
    return {
      rule: 'repeated_message',
      severity: 'warning',
      title: `${nameOf(agentId)} keeps sending ${nameOf(receiverAgentId)} the same message`,
      explanation: `${run.length} messages with identical content were sent within ${config.repeatWindowSeconds} seconds. The threshold is ${config.repeatThreshold}.`,
      suggestion: 'Check whether the receiver ever answers, and what would let the sender move on.',
      agentId: agentId ?? null,
      evidence: ids(run),
      dedupeKey: `repeated_message:${key}`,
      basis: 'rule',
    } satisfies AlertCandidate;
  });
};

const repeatedToolCalls: Rule = (events, config, nameOf) => {
  // A declared retry (attempt > 1) belongs to the retry rule, not this one.
  const groups = groupBy(events, (e) =>
    e.eventType === 'agent.tool.called' && e.payload?.fingerprint && (e.payload.attempt ?? 1) === 1
      ? JSON.stringify([e.agentId, e.payload.toolName, e.payload.fingerprint])
      : null,
  );
  return [...groups].flatMap(([key, group]) => {
    const run = burst(group, config.repeatThreshold, config.repeatWindowSeconds * 1000);
    if (!run) return [];
    const { agentId, payload } = run[0]!;
    return {
      rule: 'repeated_tool_call',
      severity: 'warning',
      title: `${nameOf(agentId)} keeps calling ${payload?.toolName} with the same input`,
      explanation: `${run.length} calls with equivalent input were made within ${config.repeatWindowSeconds} seconds. The threshold is ${config.repeatThreshold}.`,
      suggestion:
        'Compare the results of these calls. If they do not change, the agent may be looping.',
      agentId: agentId ?? null,
      evidence: ids(run),
      dedupeKey: `repeated_tool_call:${key}`,
      basis: 'rule',
    } satisfies AlertCandidate;
  });
};

const repeatedToolFailures: Rule = (events, config, nameOf) => {
  const groups = groupBy(events, (e) =>
    e.eventType === 'agent.tool.completed'
      ? JSON.stringify([e.agentId, e.payload?.toolName])
      : null,
  );
  return [...groups].flatMap(([key, group]) => {
    let run: StoredEvent[] = [];
    let worst: StoredEvent[] = [];
    for (const event of group) {
      run = event.payload?.error ? [...run, event] : [];
      if (run.length >= worst.length && run.length > 0) worst = run;
    }
    if (worst.length < config.toolFailureThreshold) return [];
    const { agentId, payload } = last(worst);
    return {
      rule: 'repeated_tool_failure',
      severity: 'critical',
      title: `${payload?.toolName} failed ${worst.length} times in a row for ${nameOf(agentId)}`,
      explanation: `No successful call came between these failures. Last error: ${payload?.error?.message ?? payload?.error?.code ?? 'not reported'}.`,
      suggestion: 'Open the last failure and check the tool, its credentials and its input.',
      agentId: agentId ?? null,
      evidence: ids(worst),
      dedupeKey: `repeated_tool_failure:${key}`,
      basis: 'rule',
    } satisfies AlertCandidate;
  });
};

const excessiveRetries: Rule = (events, config, nameOf) => {
  const groups = groupBy(events, (e) =>
    e.eventType === 'agent.tool.called' && (e.payload?.attempt ?? 1) > 1
      ? JSON.stringify([e.agentId, e.payload?.toolName])
      : null,
  );
  return [...groups].flatMap(([key, group]) => {
    const highest = Math.max(...group.map((e) => e.payload?.attempt ?? 1));
    if (highest < config.retryThreshold) return [];
    const { agentId, payload } = last(group);
    return {
      rule: 'excessive_retries',
      severity: 'warning',
      title: `${nameOf(agentId)} reached attempt ${highest} of ${payload?.toolName}`,
      explanation: `The agent reported attempt number ${highest}. The threshold is ${config.retryThreshold}.`,
      suggestion:
        'Check whether retrying can succeed at all, and whether the runtime has a retry limit.',
      agentId: agentId ?? null,
      evidence: ids(group),
      dedupeKey: `excessive_retries:${key}`,
      basis: 'rule',
    } satisfies AlertCandidate;
  });
};

const unknownTools: Rule = (events, _config, nameOf) => {
  const groups = groupBy(events, (e) =>
    e.eventType === 'agent.tool.completed' && e.payload?.error?.code === UNKNOWN_TOOL
      ? JSON.stringify([e.agentId, e.payload.toolName])
      : null,
  );
  return [...groups].map(([key, group]) => {
    const { agentId, payload } = group[0]!;
    const times = group.length === 1 ? 'once' : `${group.length} times`;
    return {
      rule: 'unknown_tool',
      severity: 'warning',
      title: `${nameOf(agentId)} tried to use ${payload?.toolName}, which does not exist`,
      explanation: `The model asked ${times} for a tool that this agent does not have. Nothing was run.`,
      suggestion: `Check this answer: it may claim something that only ${payload?.toolName} could have done. Then add the tool, or tell the agent which tools it has.`,
      agentId: agentId ?? null,
      evidence: ids(group),
      dedupeKey: `unknown_tool:${key}`,
      basis: 'rule',
    } satisfies AlertCandidate;
  });
};

/** An answer may well say that the step failed, so this only asks a person to look. */
const answersAfterFailure: Rule = (events, _config, nameOf) => {
  if (events.some((e) => e.eventType === 'mission.failed')) return [];
  const alerts: AlertCandidate[] = [];
  // The last failure of each agent, until the agent calls another tool.
  const failed = new Map<string, StoredEvent>();
  for (const event of events) {
    const { agentId, eventType, payload } = event;
    if (!agentId) continue;
    if (eventType === 'agent.tool.called') failed.delete(agentId);
    // Calls to tools that do not exist have their own rule.
    if (eventType === 'agent.tool.completed' && payload?.error)
      if (payload.error.code !== UNKNOWN_TOOL) failed.set(agentId, event);
    const failure = failed.get(agentId);
    const answers =
      eventType === 'agent.completed' ||
      (eventType === 'agent.message.sent' && event.receiverAgentId === USER_ID);
    if (!answers || !failure) continue;
    failed.delete(agentId);
    const { toolName, error } = failure.payload!;
    alerts.push({
      rule: 'answered_after_failure',
      severity: 'warning',
      title: `Check the answer of ${nameOf(agentId)}: ${toolName} failed just before it`,
      explanation: `${nameOf(agentId)} called no other tool after this failure. Reported error: ${error?.message ?? error?.code ?? 'no details'}.`,
      suggestion:
        'It is fine if the answer says that this step failed. If it claims success, the agent may have made that up.',
      agentId,
      evidence: [failure.eventId, event.eventId],
      dedupeKey: `answered_after_failure:${failure.eventId}`,
      basis: 'rule',
    });
  }
  return alerts;
};

const circularHandoffs: Rule = (events, config, nameOf) => {
  const handoffs = events.filter((e) => e.eventType === 'agent.handoff');
  const found = new Map<string, AlertCandidate>();
  // Look for a chain A→B→…→A that repeats back to back.
  for (let length = 2; length <= 6; length++) {
    const needed = length * config.handoffCycleThreshold;
    for (let start = 0; start + needed <= handoffs.length; start++) {
      const run = handoffs.slice(start, start + needed);
      const linked = run.every(
        (e, i) =>
          e.receiverAgentId === (run[i + 1] ?? run[0]!).agentId && e.agentId !== e.receiverAgentId,
      );
      const periodic = run.every((e, i) => e.agentId === run[i % length]!.agentId);
      if (!linked || !periodic) continue;
      const members = run.slice(0, length).map((e) => e.agentId!);
      if (new Set(members).size !== length) continue;
      const key = `circular_handoff:${JSON.stringify([...members].sort())}`;
      found.set(key, {
        rule: 'circular_handoff',
        severity: 'warning',
        title: `Work is going in circles between ${members.map(nameOf).join(', ')}`,
        explanation: `The handoff ${[...members, members[0]].map(nameOf).join(' → ')} happened at least ${config.handoffCycleThreshold} times in a row.`,
        suggestion:
          'Check what each agent expects before it accepts the work, and who decides it is done.',
        agentId: members[0]!,
        evidence: ids(run),
        dedupeKey: key,
        basis: 'rule',
      });
    }
  }
  return [...found.values()];
};

const failures: Rule = (events, _config, nameOf) =>
  events.flatMap((e): AlertCandidate[] => {
    if (e.eventType !== 'agent.failed' && e.eventType !== 'mission.failed') return [];
    const isAgent = e.eventType === 'agent.failed';
    const reason = e.payload?.error?.message ?? e.payload?.error?.code;
    return [
      {
        rule: isAgent ? 'agent_failed' : 'mission_failed',
        severity: 'critical',
        title: isAgent
          ? `${nameOf(e.agentId)} reported a failure`
          : 'The mission reported a failure',
        explanation: reason ? `Reported error: ${reason}` : 'No error details were reported.',
        suggestion: 'Look at the events just before the failure in the timeline.',
        agentId: e.agentId ?? null,
        evidence: [e.eventId],
        dedupeKey: `failed:${e.eventId}`,
        basis: 'rule',
      },
    ];
  });

const RULES: Rule[] = [
  repeatedMessages,
  repeatedToolCalls,
  repeatedToolFailures,
  excessiveRetries,
  unknownTools,
  answersAfterFailure,
  circularHandoffs,
  failures,
];

/** Checks that only depend on recorded events. `events` must be in occurrence order. */
export function evaluateEvents(
  events: readonly StoredEvent[],
  config: MonitorConfig,
  agents: readonly NamedAgent[],
): AlertCandidate[] {
  const nameOf = namesOf(agents);
  return RULES.flatMap((rule) => rule(events, config, nameOf));
}

export interface TimeCheckInput {
  startedAt: string;
  /** When Missionglass last received something, on this machine's clock. */
  lastReceivedAt: string;
  agents: readonly MissionAgent[];
}

/** Checks that depend on the clock. Only call this for missions that are still running. */
export function evaluateTime(
  mission: TimeCheckInput,
  config: MonitorConfig,
  now: number,
): AlertCandidate[] {
  const alerts: AlertCandidate[] = [];
  const latest = [...mission.agents].sort(
    (a, b) => Date.parse(b.lastEventAt) - Date.parse(a.lastEventAt),
  )[0];
  const evidence = latest ? [latest.lastEventId] : [];
  const paused = mission.agents.some((a) => a.state === 'paused');
  const silentFor = Math.floor((now - Date.parse(mission.lastReceivedAt)) / 1000);

  if (latest && !paused && silentFor >= config.stallSeconds) {
    alerts.push({
      rule: 'stalled',
      severity: 'warning',
      title: 'The mission has gone quiet',
      explanation: `No event has arrived for ${config.stallSeconds} seconds or more, and the mission has not reported that it ended. The last event came from ${namesOf(mission.agents)(latest.id)}, whose last reported state was "${latest.state}".`,
      suggestion:
        'Check whether the process is still running. A program that exits without ending its mission looks the same as a stall.',
      agentId: latest.id,
      evidence,
      dedupeKey: `stalled:${latest.lastEventId}`,
      basis: 'rule',
    });
  }
  if (now - Date.parse(mission.startedAt) >= config.missionTimeoutSeconds * 1000) {
    alerts.push({
      rule: 'mission_timeout',
      severity: 'warning',
      title: 'The mission is taking longer than its limit',
      explanation: `It has been running for more than ${config.missionTimeoutSeconds} seconds without reporting that it ended.`,
      suggestion:
        'Check the timeline for the step that took longest, or raise the limit in Settings.',
      agentId: null,
      evidence,
      dedupeKey: 'mission_timeout',
      basis: 'rule',
    });
  }
  return alerts;
}
