import { memo, useMemo, useState } from 'react';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import { isNote, messageDirection, onlyAgents, type AgentView } from '@missionglass/mission-model';
import { formatClock, isMarkdown, plural } from '../format';
import { Empty } from '../ui';
import { Written } from '../Written';
import { isSelected, type Selectable } from './selection';

/** The page around it counts the seconds. The rows only change with what they show. */
export const Conversation = memo(function Conversation({
  events,
  agents,
  selection,
  onSelect,
  nameOf,
}: { events: StoredEvent[]; agents: AgentView[] } & Selectable) {
  const [text, setText] = useState('');
  const [thread, setThread] = useState(() =>
    selection?.kind === 'edge' ? threadKey(selection.from, selection.to) : '',
  );
  const messages = useMemo(
    () =>
      events.flatMap((event): { event: StoredEvent; from: string; to: string | null }[] => {
        const direction = messageDirection(event);
        if (direction) return [{ event, ...direction }];
        return isNote(event) ? [{ event, from: event.agentId!, to: null }] : [];
      }),
    [events],
  );
  const threads = useMemo(() => {
    const counts = new Map<string, { pair: [string, string]; count: number }>();
    for (const { from, to } of messages) {
      if (to === null) continue;
      const key = threadKey(from, to);
      const entry = counts.get(key) ?? { pair: [from, to] as [string, string], count: 0 };
      entry.count++;
      counts.set(key, entry);
    }
    return [...counts];
  }, [messages]);
  const query = text.trim().toLowerCase();
  const shown = messages.filter(
    ({ event, from, to }) =>
      (!thread || (to !== null && threadKey(from, to) === thread)) &&
      (!query ||
        `${nameOf(from)} ${to === null ? 'note' : nameOf(to)} ${event.payload?.message ?? ''}`
          .toLowerCase()
          .includes(query)),
  );

  if (messages.length === 0)
    return (
      <Empty title="No messages so far">
        <p>
          {plural(onlyAgents(agents).length, 'agent')} took part up to this point, and none has sent
          a message or handed work over.
        </p>
      </Empty>
    );
  return (
    <div className="conversation">
      <div className="threads" role="group" aria-label="Threads">
        <button type="button" aria-pressed={!thread} onClick={() => setThread('')}>
          Everyone <span>{messages.length}</span>
        </button>
        {threads.map(([key, { pair, count }]) => (
          <button
            key={key}
            type="button"
            aria-pressed={thread === key}
            onClick={() => setThread(key)}
          >
            {nameOf(pair[0])} and {nameOf(pair[1])} <span>{count}</span>
          </button>
        ))}
      </div>
      <div className="messages">
        <input
          type="search"
          aria-label="Search messages"
          placeholder="Search messages"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {shown.length === 0 && <p className="hint">No message matches.</p>}
        <ol>
          {shown.map(({ event, from, to }) => (
            <li key={event.eventId}>
              <button
                type="button"
                aria-pressed={isSelected(selection, 'event', event.eventId)}
                onClick={() => onSelect({ kind: 'event', id: event.eventId })}
              >
                <span className="meta">
                  <b>{nameOf(from)}</b>
                  {to === null ? (
                    <span className="tag">Note while working</span>
                  ) : (
                    <>
                      {' to '}
                      <b>{nameOf(to)}</b>
                    </>
                  )}
                  {event.eventType === 'agent.handoff' && <span className="tag">Handoff</span>}
                  {!!event.payload?.redactions && (
                    <span className="tag">{event.payload.redactions} redacted</span>
                  )}
                  <time dateTime={event.occurredAt}>{formatClock(event.occurredAt)}</time>
                </span>
                {event.payload?.message !== undefined ? (
                  <span className="text">
                    {isMarkdown(event) ? (
                      <Written text={event.payload.message} />
                    ) : (
                      event.payload.message
                    )}
                  </span>
                ) : (
                  <span className="text missing">
                    {event.payload?.withheld?.includes('message')
                      ? 'Text not captured. Message text is off for this project or in the SDK.'
                      : 'The event had no text.'}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
});

const threadKey = (a: string, b: string) => JSON.stringify([a, b].sort());
