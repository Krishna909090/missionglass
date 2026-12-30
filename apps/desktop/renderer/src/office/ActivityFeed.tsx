import { useMemo } from 'react';
import type { Alert, MissionSummary } from '@missionglass/shared';
import { useData } from '../data';
import { formatClock, formatFull, missionTitle } from '../format';
import { SeverityMark, StateBadge } from '../ui';
import { recentActivity, type Activity } from './activity';
import { MOST_FEEDS } from './crew';
import { useOffice } from './store';

/** What just happened, in words. Every line leads to the event or alert that it is made from. */
export function ActivityFeed({
  followed,
  running,
  alerts,
  nameOf,
}: {
  followed: MissionSummary[];
  /** How many missions run. Not all of them may be followed. */
  running: number;
  alerts: Alert[];
  nameOf: (id: string) => string;
}) {
  const { go } = useData();
  const feeds = useOffice((office) => office.feeds);
  const items = useMemo(() => recentActivity(feeds, alerts, nameOf), [feeds, alerts, nameOf]);
  const open = ({ missionId, alertId, eventId }: Activity) =>
    go({ page: 'mission', missionId, ...(alertId ? { alertId } : { eventId }) });
  return (
    <section className="office-side" aria-label="Activity">
      {followed.length > 0 && (
        <ul className="rows">
          {followed.map((mission) => (
            <li key={mission.id}>
              <button type="button" onClick={() => go({ page: 'mission', missionId: mission.id })}>
                <span className="grow">{missionTitle(mission)}</span>
                <StateBadge state={mission.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {running > MOST_FEEDS && (
        <p className="hint">
          {running} missions are running. The activity below is that of the newest {MOST_FEEDS}.
        </p>
      )}
      <h2>Activity</h2>
      {items.length === 0 && <p className="hint">Nothing has happened yet.</p>}
      <ol className="activity">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" data-tone={item.tone} onClick={() => open(item)}>
              <time dateTime={item.at} title={formatFull(item.at)}>
                {formatClock(item.at)}
              </time>
              <span>
                {item.alertId && item.tone !== 'plain' && item.tone !== 'error' && (
                  <SeverityMark severity={item.tone} />
                )}
                {item.text}
                {item.detail && <small>{item.detail}</small>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
