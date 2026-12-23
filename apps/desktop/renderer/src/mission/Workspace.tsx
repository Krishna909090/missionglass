import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildMissionView } from '@agentradar/mission-model';
import { paths, api } from '../api';
import { MAX_EVENTS, useData, useMissionEvents, useNow } from '../data';
import { formatCount, formatDuration, missionTitle, plural } from '../format';
import { DangerButton, Empty, ErrorText, Segments, StateBadge } from '../ui';
import { Conversation } from './Conversation';
import { Inspector } from './Inspector';
import { Lanes } from './Lanes';
import { Metrics } from './Metrics';
import { Network } from './Network';
import type { Selection } from './selection';
import { Timeline } from './Timeline';

type Tab = 'network' | 'conversation' | 'timeline' | 'metrics';
/** Replay skips over quiet stretches, so a one hour wait does not take an hour. */
const LONGEST_REPLAY_GAP = 1500;

export function Workspace({ missionId }: { missionId: string }) {
  const { project, missions, alerts, route, go } = useData();
  const summary = missions?.find((m) => m.id === missionId);
  const { events, partial, error } = useMissionEvents(
    project!.id,
    missionId,
    summary?.eventCount ?? 0,
  );
  const [tab, setTab] = useState<Tab>('network');
  const [selection, setSelection] = useState<Selection>(
    route.alertId ? { kind: 'alert', id: route.alertId } : null,
  );
  /** How many events are shown. null follows the live mission. */
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const now = useNow(1000);

  const total = events?.length ?? 0;
  const position = Math.min(cursor ?? total, total);
  const shown = useMemo(() => events?.slice(0, position) ?? [], [events, position]);
  const view = useMemo(() => buildMissionView(shown), [shown]);
  const everyone = useMemo(() => buildMissionView(events ?? []).agents, [events]);
  const names = useMemo(() => new Map(everyone.map((a) => [a.id, a.name])), [everyone]);
  const nameOf = useCallback((id: string) => names.get(id) ?? id, [names]);
  const missionAlerts = useMemo(
    () => alerts.filter((a) => a.projectId === project!.id && a.missionId === missionId),
    [alerts, project, missionId],
  );

  useEffect(() => {
    if (!playing || !events) return;
    const next = events[position];
    if (!next) return;
    const previous = events[position - 1];
    const gap = previous ? Date.parse(next.occurredAt) - Date.parse(previous.occurredAt) : 0;
    const timer = setTimeout(
      () => {
        setCursor(position + 1);
        if (position + 1 >= events.length) setPlaying(false);
      },
      Math.max(30, Math.min(gap, LONGEST_REPLAY_GAP) / speed),
    );
    return () => clearTimeout(timer);
  }, [playing, events, position, speed]);

  if (error && !events)
    return (
      <div className="page">
        <ErrorText text={error} />
      </div>
    );
  if (!events)
    return (
      <div className="page" aria-busy>
        <p>Loading the mission…</p>
      </div>
    );
  if (events.length === 0)
    return (
      <div className="page">
        <Empty title="This mission has no events">
          <p>It may have been deleted, or its events passed the retention period.</p>
          <button type="button" onClick={() => go({ page: 'missions' })}>
            Back to missions
          </button>
        </Empty>
      </div>
    );

  const replaying = cursor !== null;
  const start = Date.parse(view.startedAt ?? view.firstEventAt ?? events[0]!.occurredAt);
  const end = view.endedAt
    ? Date.parse(view.endedAt)
    : replaying
      ? Date.parse(view.lastEventAt ?? events[0]!.occurredAt)
      : now;
  const shared = { selection, onSelect: setSelection, nameOf };

  return (
    <div className="workspace">
      <header>
        <div>
          <button type="button" className="link" onClick={() => go({ page: 'missions' })}>
            Missions
          </button>
          <h1>{summary ? missionTitle(summary) : missionId}</h1>
          <p className="goal">
            {view.goal ?? summary?.goal ?? 'This mission has not reported a goal.'}
          </p>
        </div>
        <div className="figures">
          <StateBadge state={view.status} />
          <span>{formatDuration(end - start)}</span>
          <span>{plural(view.agents.length, 'agent')}</span>
          <span>{plural(shown.length, 'event')}</span>
        </div>
      </header>
      {partial && (
        <p className="notice">
          This mission has more than {formatCount(MAX_EVENTS)} events. Only the newest{' '}
          {formatCount(events.length)} are shown, so counts and states cover that part alone. An
          export from Settings has all of them.
        </p>
      )}

      <div className="tabs">
        <Segments
          label="View"
          value={tab}
          onChange={setTab}
          options={[
            ['network', 'Network'],
            ['conversation', 'Conversation'],
            ['timeline', 'Timeline'],
            ['metrics', 'Metrics'],
          ]}
        />
        {replaying && (
          <span className="notice">Replay of recorded events. Nothing is run again.</span>
        )}
      </div>

      <div className="stage">
        {tab === 'network' && <Network view={view} everyone={everyone} {...shared} />}
        {tab === 'conversation' && <Conversation events={shown} agents={everyone} {...shared} />}
        {tab === 'timeline' && (
          <Timeline events={shown} agents={everyone} alerts={missionAlerts} {...shared} />
        )}
        {tab === 'metrics' && <Metrics view={view} />}
      </div>

      <Inspector events={shown} view={view} alerts={missionAlerts} {...shared}>
        <DangerButton
          label="Delete mission"
          title="Delete this mission?"
          explanation={`This permanently deletes its ${formatCount(summary?.eventCount ?? total)} events, alerts and notes.`}
          action={async () => {
            await api.request('DELETE', paths.mission(project!.id, missionId));
            go({ page: 'missions' });
          }}
        />
      </Inspector>

      <Lanes
        events={events}
        agents={everyone}
        alerts={missionAlerts}
        position={position}
        live={!replaying}
        running={summary?.status === 'running'}
        playing={playing}
        speed={speed}
        onSpeed={setSpeed}
        onSeek={(next) => {
          setPlaying(false);
          setCursor(next);
        }}
        onPlay={() => {
          if (playing) return setPlaying(false);
          if (position >= total) setCursor(0);
          else setCursor(position);
          setPlaying(true);
        }}
        onLive={() => {
          setPlaying(false);
          setCursor(null);
        }}
        {...shared}
      />
    </div>
  );
}
