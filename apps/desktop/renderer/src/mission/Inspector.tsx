import type { ReactNode } from 'react';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import type { MissionView } from '@missionglass/mission-model';
import type { Alert } from '@missionglass/shared';
import { AlertCard } from '../Alerts';
import {
  describeEvent,
  fieldName,
  formatClock,
  formatCount,
  formatDuration,
  formatFull,
  isMarkdown,
  messageLine,
  NOT_REPORTED,
} from '../format';
import { Ago, SeverityMark, StateBadge } from '../ui';
import { Written } from '../Written';
import type { Selectable } from './selection';

type Props = {
  events: StoredEvent[];
  view: MissionView;
  alerts: Alert[];
  onOpenProfile: (agentId: string) => void;
  children: ReactNode;
} & Selectable;

export function Inspector(props: Props) {
  const { selection, onSelect } = props;
  return (
    <section className="inspector" aria-label="Details">
      {selection && (
        <button type="button" className="link" onClick={() => onSelect(null)}>
          Back to mission details
        </button>
      )}
      <Body {...props} />
    </section>
  );
}

function Body(props: Props) {
  const { events, view, alerts, selection, onSelect, nameOf, onOpenProfile, children } = props;
  const list = (items: StoredEvent[]) => (
    <EventList events={items} onSelect={onSelect} nameOf={nameOf} />
  );
  if (!selection)
    return (
      <>
        <h2>Alerts</h2>
        {alerts.length === 0 && <p className="hint">None for this mission.</p>}
        <ul className="rows">
          {alerts.map((alert) => (
            <li key={alert.id}>
              <button type="button" onClick={() => onSelect({ kind: 'alert', id: alert.id })}>
                <SeverityMark severity={alert.severity} />
                <span className="grow">{alert.title}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="hint">
          Select an agent, a line between agents or an event to see its details.
        </p>
        {children}
      </>
    );

  if (selection.kind === 'alert') {
    const alert = alerts.find((a) => a.id === selection.id);
    if (!alert) return <p className="hint">This alert no longer exists.</p>;
    const evidence = events.filter((e) => alert.evidence.includes(e.eventId));
    const missing = alert.evidence.length - evidence.length;
    return (
      <>
        <AlertCard key={alert.id} alert={alert} />
        <h3>Evidence</h3>
        {list(evidence)}
        {missing > 0 && (
          <p className="hint">
            {formatCount(missing)} more not in view. They come later than the replay position, or
            are no longer stored.
          </p>
        )}
      </>
    );
  }

  if (selection.kind === 'agent') {
    const agent = view.agents.find((a) => a.id === selection.id);
    if (!agent) return <p className="hint">This agent has not appeared yet at this point.</p>;
    return (
      <>
        <h2>{agent.name}</h2>
        <StateBadge state={agent.state} />
        <button type="button" onClick={() => onOpenProfile(agent.id)}>
          Open profile
        </button>
        <p className="hint">
          Last reported state, from an event <Ago at={agent.lastSeenAt} />.
        </p>
        <Facts
          items={[
            ['Id', agent.id],
            ['Role', agent.role],
            ['Responsibility', agent.responsibility],
            ['Provider', agent.provider],
            ['Framework', agent.framework],
            ['Model', agent.model],
            ['Last error', agent.lastError],
          ]}
          showMissing
        />
        <h3>Latest events</h3>
        {list(
          events.filter((e) => e.agentId === agent.id || e.receiverAgentId === agent.id).slice(-12),
        )}
      </>
    );
  }

  if (selection.kind === 'edge') {
    const { from, to } = selection;
    return (
      <>
        <h2>
          {nameOf(from)} to {nameOf(to)}
        </h2>
        {list(events.filter((e) => e.agentId === from && e.receiverAgentId === to))}
      </>
    );
  }

  const event = events.find((e) => e.eventId === selection.id);
  if (!event) return <p className="hint">This event is later than the replay position.</p>;
  const { payload } = event;
  const related = events.filter(
    (e) =>
      e !== event &&
      ((payload?.toolCallId && e.payload?.toolCallId === payload.toolCallId) ||
        (event.correlationId && e.correlationId === event.correlationId) ||
        (event.traceId && e.traceId === event.traceId) ||
        e.eventId === event.parentEventId ||
        e.parentEventId === event.eventId),
  );
  const linked = alerts.filter((a) => a.evidence.includes(event.eventId));
  return (
    <>
      <h2>{describeEvent(event, nameOf)}</h2>
      <p className="hint">{formatFull(event.occurredAt)}</p>
      {payload?.error && (
        <p className="error">
          {[payload.error.code, payload.error.message].filter(Boolean).join(': ')}
        </p>
      )}
      {payload?.message !== undefined && (
        <blockquote>
          {isMarkdown(event) ? <Written text={payload.message} /> : payload.message}
        </blockquote>
      )}
      {payload?.toolInput !== undefined && <Json label="Input" value={payload.toolInput} />}
      {payload?.toolOutput !== undefined && <Json label="Output" value={payload.toolOutput} />}
      {payload?.withheld?.map((field) => (
        <p key={field} className="missing">
          {fieldName(field)} not captured.
        </p>
      ))}
      {payload?.truncated?.map((field) => (
        <p key={field} className="missing">
          {fieldName(field)} was too long and has been cut.
        </p>
      ))}
      <Facts
        items={[
          ['Goal', payload?.goal],
          [
            'Duration',
            payload?.durationMs === undefined ? null : formatDuration(payload.durationMs),
          ],
          ['Attempt', payload?.attempt],
          ['Tokens in', payload?.usage?.inputTokens],
          ['Tokens out', payload?.usage?.outputTokens],
          ['Values redacted', payload?.redactions],
          ['Provider', event.provider],
          ['Framework', event.framework],
          ['Model', event.model],
          ['Trace', event.traceId],
          ['Span', event.spanId],
          ['Correlation', event.correlationId],
          ['Received', formatFull(event.receivedAt)],
        ]}
      />
      {linked.length > 0 && (
        <>
          <h3>Evidence for</h3>
          <ul className="rows">
            {linked.map((alert) => (
              <li key={alert.id}>
                <button type="button" onClick={() => onSelect({ kind: 'alert', id: alert.id })}>
                  <SeverityMark severity={alert.severity} />
                  <span className="grow">{alert.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {related.length > 0 && (
        <>
          <h3>Linked events</h3>
          {list(related)}
        </>
      )}
      <details>
        <summary>Stored event</summary>
        <pre>{JSON.stringify(event, null, 2)}</pre>
      </details>
    </>
  );
}

function EventList({
  events,
  onSelect,
  nameOf,
}: { events: StoredEvent[] } & Pick<Selectable, 'onSelect' | 'nameOf'>) {
  if (events.length === 0) return <p className="hint">None at this point.</p>;
  return (
    <ul className="rows">
      {events.map((event) => (
        <li key={event.eventId}>
          <button type="button" onClick={() => onSelect({ kind: 'event', id: event.eventId })}>
            <time dateTime={event.occurredAt}>{formatClock(event.occurredAt)}</time>
            <span className="grow">
              {describeEvent(event, nameOf)}
              {event.payload?.message && <small>{messageLine(event)}</small>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <>
      <h3>{label}</h3>
      <pre>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
    </>
  );
}

function Facts({
  items,
  showMissing = false,
}: {
  items: [string, string | number | null | undefined][];
  showMissing?: boolean;
}) {
  const shown = items.filter(([, value]) => showMissing || (value !== null && value !== undefined));
  return (
    <dl className="facts">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? <span className="missing">{NOT_REPORTED}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}
