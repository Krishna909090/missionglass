import type { StoredEvent } from '@missionglass/event-protocol/core';
import { messageDirection } from '@missionglass/mission-model';
import { freshEvents } from '../mission/network/flow';

/** Something that happened a moment ago and that the office shows once. */
export interface Cue {
  id: string;
  kind: 'message' | 'handoff';
  from: string;
  to: string;
}

/**
 * What has just been sent. Events that were loaded, came twice or are old give nothing, because
 * nothing happens in the office at that moment.
 */
export function cuesFrom(
  before: readonly StoredEvent[],
  events: readonly StoredEvent[],
  now: number,
): Cue[] {
  return freshEvents({ events: before, mode: 'live' }, events, 'live', now).flatMap((event) => {
    const direction = messageDirection(event);
    return direction && direction.from !== direction.to
      ? [
          {
            id: event.eventId,
            kind: event.eventType === 'agent.handoff' ? ('handoff' as const) : ('message' as const),
            ...direction,
          },
        ]
      : [];
  });
}
