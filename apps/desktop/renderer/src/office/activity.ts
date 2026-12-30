import type { StoredEvent } from '@missionglass/event-protocol/core';
import type { Alert, Severity } from '@missionglass/shared';
import { describeEvent, eventDetail, isError } from '../format';
import type { MissionFeed } from './crew';

export interface Activity {
  id: string;
  at: string;
  text: string;
  detail: string;
  tone: 'plain' | 'error' | Severity;
  agentId: string | null;
  missionId: string;
  eventId?: string;
  alertId?: string;
}

/** Steps that say what an agent did. A call that worked is already in the list from its start. */
function isNews(event: StoredEvent): boolean {
  switch (event.eventType) {
    case 'agent.status.changed':
    case 'agent.message.received':
    case 'agent.registered':
      return false;
    case 'agent.tool.completed':
      return isError(event);
    default:
      return true;
  }
}

const MOST = 60;

/** What happened in the missions that are followed, newest first. */
export function recentActivity(
  feeds: Readonly<Record<string, MissionFeed>>,
  alerts: readonly Alert[],
  nameOf: (id: string) => string,
): Activity[] {
  const items: Activity[] = [];
  for (const [missionId, { events }] of Object.entries(feeds)) {
    let found = 0;
    for (let i = events.length - 1; i >= 0 && found < MOST; i--) {
      const event = events[i]!;
      if (!isNews(event)) continue;
      found++;
      items.push({
        id: event.eventId,
        at: event.occurredAt,
        text: describeEvent(event, nameOf),
        detail: eventDetail(event),
        tone: isError(event) ? 'error' : 'plain',
        agentId: event.agentId ?? null,
        missionId,
        eventId: event.eventId,
      });
    }
    for (const alert of alerts)
      if (alert.missionId === missionId)
        items.push({
          id: alert.id,
          at: alert.updatedAt,
          text: alert.title,
          detail: '',
          tone: alert.severity,
          agentId: alert.agentId,
          missionId,
          alertId: alert.id,
        });
  }
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, MOST);
}
