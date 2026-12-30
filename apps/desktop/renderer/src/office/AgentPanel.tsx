import { useMemo, useState, type ReactNode } from 'react';
import { USER_ID, type StoredEvent } from '@missionglass/event-protocol/core';
import { isNote, messageDirection } from '@missionglass/mission-model';
import { useData, useNow } from '../data';
import {
  describeEvent,
  eventDetail,
  formatClock,
  formatCount,
  formatDuration,
  formatFull,
  isError,
  messageLine,
  NOT_REPORTED,
  plural,
} from '../format';
import { Ago, Segments, SeverityMark, STATE_LABELS } from '../ui';
import { lastRequest, stateSpans, toolRuns, type CrewMember } from './crew';
import { roomName, type Assignment } from './departments';
import { LookBadge } from './LookBadge';
import { Portrait } from './Portrait';
import { isActive } from './look';
import { useOffice } from './store';

const MOST_ROWS = 40;
const MOST_ERRORS = 3;
const BASIS: Record<Assignment['basis'], string> = {
  profile: 'from its profile',
  role: 'guessed from its role',
  name: 'guessed from its name',
  none: 'no department known',
};

/** Everything the office knows about one agent. It can show more of it, but not control the agent. */
export function AgentPanel({
  member,
  nameOf,
  onClose,
}: {
  member: CrewMember;
  nameOf: (id: string) => string;
  onClose: () => void;
}) {
  const { go } = useData();
  const { id, missionId, look } = member;
  const feed = useOffice((office) => (missionId ? office.feeds[missionId] : undefined));
  const [tab, setTab] = useState<'events' | 'messages' | 'tools'>('events');
  const now = useNow(1000);
  const own = useMemo(() => feed?.events.filter((e) => concerns(e, id)) ?? [], [feed, id]);
  const errors = useMemo(
    () => own.filter((e) => e.agentId === id && isError(e)).slice(-MOST_ERRORS),
    [own, id],
  );
  const view = feed?.view.agents.find((a) => a.id === id);
  const request = lastRequest(feed, id);
  const sender = request?.agentId === USER_ID ? 'you' : request?.agentId && nameOf(request.agentId);
  const show = (event: StoredEvent) =>
    go({ page: 'mission', missionId: event.missionId, eventId: event.eventId });
  // Time goes on for an agent that works, and stands still for one that is done.
  const end = isActive(look) ? now : view ? Date.parse(view.lastSeenAt) : 0;
  const handoffs = feed?.view.edges.filter((edge) => edge.handoffs > 0) ?? [];
  const listOf = (ids: string[]) => ids.map(nameOf).join(', ');
  const cameFrom = listOf(handoffs.filter((edge) => edge.to === id).map((edge) => edge.from));
  const wentTo = listOf(handoffs.filter((edge) => edge.from === id).map((edge) => edge.to));

  return (
    <section className="office-side agent-panel" aria-label={`Details of ${member.name}`}>
      <header>
        <Portrait member={member} size={48} />
        <div>
          <h2>{member.name}</h2>
          <p>{member.role ?? roomName(member.assignment.room)}</p>
          <LookBadge look={look} />
        </div>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </header>
      <Explanation member={member} />
      {view && <States events={own} id={id} end={end} />}

      <dl className="facts">
        {missionId && (
          <>
            <Fact label="Mission">{member.missionName ?? missionId}</Fact>
            <Fact label="Task">
              {request?.payload?.message ? (
                <button type="button" className="link task" onClick={() => show(request)}>
                  {messageLine(request)}
                </button>
              ) : (
                member.goal
              )}
              {request?.payload?.message && <small>Asked by {sender}</small>}
              {!request?.payload?.message && member.goal && <small>Goal of the mission</small>}
            </Fact>
            <Fact label="Tool">
              {member.tool ?? (feed && <span className="missing">None now</span>)}
            </Fact>
            <Fact label="Last action">
              {member.activity}
              {member.lastEventAt && (
                <small>
                  <Ago at={member.lastEventAt} />
                </small>
              )}
            </Fact>
            <Fact label="Tokens">
              {(view?.inputTokens ?? view?.outputTokens ?? null) !== null &&
                `${formatCount(view?.inputTokens ?? 0)} in, ${formatCount(view?.outputTokens ?? 0)} out`}
            </Fact>
            {(cameFrom || wentTo) && (
              <Fact label="Handoffs">
                {cameFrom && <span className="line">From {cameFrom}</span>}
                {wentTo && <span className="line">To {wentTo}</span>}
              </Fact>
            )}
          </>
        )}
        <Fact label="Model">{[member.provider, member.model].filter(Boolean).join(' · ')}</Fact>
      </dl>

      <div className="actions start">
        {missionId && (
          <>
            <button
              type="button"
              className="primary"
              onClick={() => go({ page: 'mission', missionId, tab: 'timeline' })}
            >
              Open full trace
            </button>
            <button type="button" onClick={() => go({ page: 'mission', missionId })}>
              Open mission
            </button>
          </>
        )}
        <button type="button" onClick={() => go({ page: 'agent', agentId: id })}>
          Agent profile
        </button>
      </div>

      {member.alerts.length > 0 && (
        <>
          <h3>Open alerts</h3>
          <ul className="rows">
            {member.alerts.map((alert) => (
              <li key={alert.id}>
                <button
                  type="button"
                  onClick={() =>
                    go({ page: 'mission', missionId: alert.missionId, alertId: alert.id })
                  }
                >
                  <SeverityMark severity={alert.severity} />
                  <span className="grow">{alert.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {errors.length > 0 && (
        <>
          <h3>Recent errors</h3>
          <Rows events={errors.toReversed()} nameOf={nameOf} onOpen={show} />
        </>
      )}

      {missionId && (
        <>
          <Segments
            label="What to show of this agent"
            value={tab}
            onChange={setTab}
            options={[
              ['events', 'Live events'],
              ['messages', 'Messages'],
              ['tools', 'Tools'],
            ]}
          />
          {!feed && <p className="hint">Loading the events…</p>}
          {feed && tab === 'events' && (
            <Rows events={own.slice(-MOST_ROWS).toReversed()} nameOf={nameOf} onOpen={show} />
          )}
          {feed && tab === 'tools' && <Tools events={own} member={member} onOpen={show} />}
          {feed && tab === 'messages' && (
            <Rows
              events={own
                .filter((e) => messageDirection(e) !== null || isNote(e))
                .slice(-MOST_ROWS)
                .toReversed()}
              nameOf={nameOf}
              onOpen={show}
            />
          )}
        </>
      )}

      <details>
        <summary>More about this agent</summary>
        <dl className="facts">
          <Fact label="Agent ID">
            <code>{id}</code>
          </Fact>
          {missionId && (
            <Fact label="Session">
              <code>{missionId}</code>
              {member.missionStatus && <small>{member.missionStatus}</small>}
            </Fact>
          )}
          <Fact label="Department">
            {roomName(member.assignment.room)}
            <small>{BASIS[member.assignment.basis]}</small>
          </Fact>
          <Fact label="Framework">{member.framework}</Fact>
          {view && (
            <Fact label="So far">
              {plural(view.toolCalls, 'tool call')}
              {view.toolFailures > 0 && ` (${view.toolFailures} failed)`}, {view.sent} sent,{' '}
              {view.received} received
            </Fact>
          )}
        </dl>
      </details>
    </section>
  );
}

/** The states that the agent reported, one after the other. */
function States({ events, id, end }: { events: StoredEvent[]; id: string; end: number }) {
  const spans = stateSpans(events, id, end);
  const [first, last] = [spans[0], spans.at(-1)];
  if (!first || !last || last.to <= first.from) return null;
  const whole = last.to - first.from;
  return (
    <figure>
      <div className="states" role="img" aria-label="States of this agent over time">
        {spans.map(({ state, from, to }) => (
          <span
            key={from + state}
            data-state={state}
            title={`${STATE_LABELS[state]} for ${formatDuration(to - from)}`}
            style={{ flexGrow: (to - from) / whole }}
          />
        ))}
      </div>
      <figcaption>
        <span>{formatClock(new Date(first.from).toISOString())}</span>
        <span>{formatDuration(whole)} in this mission</span>
      </figcaption>
    </figure>
  );
}

const concerns = (event: StoredEvent, id: string) =>
  event.agentId === id || messageDirection(event)?.to === id;

/** Where the character shows something else than the last report, this says why. */
function Explanation({ member: { look, state, lastEventAt } }: { member: CrewMember }) {
  if (look === 'absent')
    return <p className="hint">This agent has a profile, but it has not sent an event so far.</p>;
  if (look === 'quiet')
    return (
      <p className="notice">
        Its last report was “{state && STATE_LABELS[state]}”, but nothing has arrived since{' '}
        {lastEventAt && formatFull(lastEventAt)}. It may still be busy, or it may have stopped.
      </p>
    );
  if (look === 'resting' && state !== 'idle')
    return <p className="hint">Its mission has ended, so it has nothing to do now.</p>;
  if (look === 'stopped') return <p className="hint">Its mission was stopped.</p>;
  if (look === 'blocked')
    return <p className="hint">It reported that it is paused, and has not resumed yet.</p>;
  if (look === 'unknown')
    return <p className="hint">It was mentioned in events, but has not reported a state.</p>;
  return null;
}

function Fact({ label, children }: { label: string; children?: ReactNode }) {
  const isMissing =
    children === null || children === undefined || children === '' || children === false;
  return (
    <div>
      <dt>{label}</dt>
      <dd>{isMissing ? <span className="missing">{NOT_REPORTED}</span> : children}</dd>
    </div>
  );
}

function Rows({
  events,
  nameOf,
  onOpen,
}: {
  events: StoredEvent[];
  nameOf: (id: string) => string;
  onOpen: (event: StoredEvent) => void;
}) {
  if (events.length === 0) return <p className="hint">None so far.</p>;
  return (
    <ol className="activity">
      {events.map((event) => (
        <li key={event.eventId}>
          <button
            type="button"
            data-tone={isError(event) ? 'error' : 'plain'}
            onClick={() => onOpen(event)}
          >
            <time dateTime={event.occurredAt} title={formatFull(event.occurredAt)}>
              {formatClock(event.occurredAt)}
            </time>
            <span>
              {describeEvent(event, nameOf)}
              <small>{eventDetail(event)}</small>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** One row for each call, with what went in and what came out. */
function Tools({
  events,
  member,
  onOpen,
}: {
  events: StoredEvent[];
  member: CrewMember;
  onOpen: (event: StoredEvent) => void;
}) {
  const runs = useMemo(() => toolRuns(events, member.id), [events, member.id]);
  if (runs.length === 0) return <p className="hint">No tool calls so far.</p>;
  const open = member.missionStatus === 'running' ? 'no result yet' : 'no result recorded';
  return (
    <ol className="activity">
      {runs
        .slice(-MOST_ROWS)
        .toReversed()
        .map(({ name, call, result }) => {
          const event = (result ?? call)!;
          const began = (call ?? result)!;
          const took = result?.payload?.durationMs;
          const [input, output] = [call && eventDetail(call), result && eventDetail(result)];
          return (
            <li key={began.eventId}>
              <button
                type="button"
                data-tone={isError(event) ? 'error' : 'plain'}
                onClick={() => onOpen(event)}
              >
                <time dateTime={began.occurredAt} title={formatFull(began.occurredAt)}>
                  {formatClock(began.occurredAt)}
                </time>
                <span>
                  {name}: {!result ? open : isError(result) ? 'failed' : 'finished'}
                  {took !== undefined && ` in ${formatDuration(took)}`}
                  {input && <small>{input}</small>}
                  {output && <small>→ {output}</small>}
                </span>
              </button>
            </li>
          );
        })}
    </ol>
  );
}
