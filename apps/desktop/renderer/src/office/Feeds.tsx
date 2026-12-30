import { useEffect, useRef, useState } from 'react';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import { buildMissionView } from '@missionglass/mission-model';
import type { MissionSummary } from '@missionglass/shared';
import { useMissionEvents } from '../data';
import { cuesFrom } from './cues';
import { useOffice } from './store';

/**
 * Reads the events of the missions that the office shows, over the connection that every page uses.
 * It draws nothing. Leaving the page ends each of these subscriptions.
 */
export function Feeds({ ids, missions }: { ids: string[]; missions: readonly MissionSummary[] }) {
  // What happened before someone came in is no news. A mission that begins later is, from its start.
  const [before] = useState(() => new Set(missions.map((m) => m.id)));
  return ids.map((id) => {
    const mission = missions.find((m) => m.id === id);
    return (
      mission && (
        <Feed
          key={id}
          projectId={mission.projectId}
          missionId={id}
          eventCount={mission.eventCount}
          isNew={!before.has(id)}
        />
      )
    );
  });
}

function Feed({
  projectId,
  missionId,
  eventCount,
  isNew,
}: {
  projectId: string;
  missionId: string;
  eventCount: number;
  isNew: boolean;
}) {
  const { events, partial } = useMissionEvents(projectId, missionId, eventCount);
  const publish = useOffice((office) => office.publish);
  const drop = useOffice((office) => office.drop);
  const shown = useRef<readonly StoredEvent[] | null>(isNew ? [] : null);
  useEffect(() => {
    if (!events) return drop(missionId);
    const cues = shown.current ? cuesFrom(shown.current, events, Date.now()) : [];
    shown.current = events;
    publish(missionId, { events, view: buildMissionView(events), partial }, cues);
  }, [events, partial, missionId, publish, drop]);
  useEffect(() => () => drop(missionId), [missionId, drop]);
  return null;
}
