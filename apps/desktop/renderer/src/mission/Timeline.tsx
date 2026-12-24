import { memo, useMemo, useState } from 'react';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import { isNote, type AgentView } from '@missionglass/mission-model';
import type { Alert } from '@missionglass/shared';
import {
  describeEvent,
  eventDetail,
  eventKind,
  eventLines,
  eventReason,
  formatDuration,
  formatFull,
  isError,
  type EventKind,
} from '../format';
import { Segments } from '../ui';
import { isSelected, type Selectable } from './selection';

/** The page around it counts the seconds. The rows only change with what they show. */
export const Timeline = memo(function Timeline({
  events,
  agents,
  alerts,
  selection,
  onSelect,
  nameOf,
}: { events: StoredEvent[]; agents: AgentView[]; alerts: Alert[] } & Selectable) {
  const [kind, setKind] = useState<'all' | EventKind | 'error'>('all');
  const [agent, setAgent] = useState('');
  const [text, setText] = useState('');
  const evidence = useMemo(() => new Set(alerts.flatMap((a) => a.evidence)), [alerts]);
  const calls = useMemo(() => {
    const begun = events.filter(
      (e) => e.eventType === 'agent.tool.called' && e.payload?.toolCallId,
    );
    return new Map(begun.map((e) => [e.payload!.toolCallId!, e]));
  }, [events]);
  const linesOf = (e: StoredEvent) =>
    eventLines(e, e.eventType === 'agent.tool.called' ? e : calls.get(e.payload?.toolCallId ?? ''));
  const query = text.trim().toLowerCase();
  const start = events[0] ? Date.parse(events[0].occurredAt) : 0;
  const shown = events.filter(
    (e) =>
      (kind === 'all' || (kind === 'error' ? isError(e) : eventKind(e) === kind)) &&
      (!agent || e.agentId === agent || e.receiverAgentId === agent) &&
      (!query ||
        `${describeEvent(e, nameOf)} ${eventDetail(e)} ${e.traceId ?? ''}`
          .toLowerCase()
          .includes(query)),
  );
  return (
    <div className="timeline">
      <div className="filters">
        <input
          type="search"
          aria-label="Search events"
          placeholder="Search events or trace id"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Segments
          label="Event type"
          value={kind}
          onChange={setKind}
          options={[
            ['all', 'All'],
            ['message', 'Messages'],
            ['tool', 'Tools'],
            ['state', 'States'],
            ['error', 'Errors'],
          ]}
        />
        <select aria-label="Agent" value={agent} onChange={(event) => setAgent(event.target.value)}>
          <option value="">Every agent</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      {shown.length === 0 && <p className="hint">No event matches.</p>}
      <ol>
        {shown.map((event) => {
          const lines = linesOf(event);
          return (
            <li key={event.eventId}>
              <button
                type="button"
                data-error={isError(event)}
                data-note={isNote(event) || undefined}
                aria-pressed={isSelected(selection, 'event', event.eventId)}
                onClick={() => onSelect({ kind: 'event', id: event.eventId })}
              >
                <time dateTime={event.occurredAt} title={formatFull(event.occurredAt)}>
                  +{formatDuration(Date.parse(event.occurredAt) - start)}
                </time>
                <span className="what">
                  {describeEvent(event, nameOf)}
                  {evidence.has(event.eventId) && <span className="tag">Alert evidence</span>}
                </span>
                <span className="detail">{lines ? eventReason(event) : eventDetail(event)}</span>
                <span className="took">
                  {event.payload?.durationMs !== undefined &&
                    formatDuration(event.payload.durationMs)}
                </span>
                {lines && <code className="lines">{lines}</code>}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
});
