import type { StoredEvent } from '@missionglass/event-protocol/core';
import { messageDirection, missionStatusFromEvent } from '@missionglass/mission-model';
import { messageLine } from '../../format';

/** `live` follows the mission, `playing` is replay, `still` is any other position. */
export type Mode = 'live' | 'playing' | 'still';

/** One recorded message on its way across the screen. */
export interface Flight {
  id: string;
  from: string;
  to: string;
  kind: 'message' | 'handoff';
  /** null when the project does not keep message text, or none was sent. */
  text: string | null;
  withheld: boolean;
}

export interface Flow {
  events: readonly StoredEvent[];
  mode: Mode;
  flights: readonly Flight[];
  /** The event that ended the mission, if it was seen to happen just now. */
  finale: { id: string; status: 'completed' | 'failed' } | null;
}

/** More than this at once is a history being loaded, not something happening now. */
const LARGEST_BURST = 40;
const MOST_FLIGHTS = 12;

export const startFlow = (events: readonly StoredEvent[], mode: Mode): Flow => ({
  events,
  mode,
  flights: [],
  finale: null,
});

/** While following live, anything received longer ago than this is history that was loaded. */
const RECENT = 20_000;

/**
 * The events that just happened from the viewer's point of view: new ones while following live, and
 * the next one in a replay. Jumping to another position replays nothing.
 */
export function freshEvents(
  before: Pick<Flow, 'events' | 'mode'>,
  events: readonly StoredEvent[],
  mode: Mode,
  now: number,
): StoredEvent[] {
  const had = before.events.length;
  if (events.length <= had) return [];
  let added: StoredEvent[];
  if (had === 0 || events[had - 1] === before.events[had - 1]) added = events.slice(had);
  else {
    // An event that happened earlier arrived late and stands between the others.
    const known = new Set(before.events.map((e) => e.eventId));
    added = events.filter((e) => !known.has(e.eventId));
  }
  if (mode === 'live') added = added.filter((e) => now - Date.parse(e.receivedAt) < RECENT);
  if (added.length <= 1) return added;
  const following = before.mode === mode && mode !== 'still';
  return following && added.length <= LARGEST_BURST ? added : [];
}

export function advance(flow: Flow, events: readonly StoredEvent[], mode: Mode, now: number): Flow {
  const fresh = freshEvents(flow, events, mode, now);
  // After a jump, messages that were under way belong to another moment.
  const jumped =
    events.length < flow.events.length ||
    (mode !== 'live' && fresh.length === 0 && events.length !== flow.events.length) ||
    (mode === 'live' && flow.mode !== 'live');
  let flights = jumped ? [] : flow.flights;
  let finale = jumped ? null : flow.finale;
  for (const event of fresh) {
    const direction = messageDirection(event);
    if (direction) {
      const flight: Flight = {
        id: event.eventId,
        ...direction,
        kind: event.eventType === 'agent.handoff' ? 'handoff' : 'message',
        text: messageLine(event) ?? null,
        withheld: event.payload?.withheld?.includes('message') ?? false,
      };
      flights = [...flights, flight].slice(-MOST_FLIGHTS);
    }
    const status = missionStatusFromEvent(event);
    if (status)
      finale = status === 'completed' || status === 'failed' ? { id: event.eventId, status } : null;
  }
  return { events, mode, flights, finale };
}

/** The ending has been shown. */
export const settle = (flow: Flow): Flow => ({ ...flow, finale: null });

export const land = (flow: Flow, id: string): Flow => ({
  ...flow,
  flights: flow.flights.filter((f) => f.id !== id),
});
