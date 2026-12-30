import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildMissionView, isNote, onlyAgents, type AgentView } from '@missionglass/mission-model';
import type { CollaborationPair } from '@missionglass/shared';
import { paths, api } from '../api';
import { ClaudeCodeHides } from '../ClaudeCode';
import { MAX_EVENTS, useData, useMissionEvents, useNow, useProjectAgents } from '../data';
import { formatCount, formatDuration, messageLine, missionTitle, plural } from '../format';
import { DangerButton, Empty, ErrorText, Segments, StateBadge } from '../ui';
import { avatarUrl } from '../workforce/avatars';
import { Conversation } from './Conversation';
import { Inspector } from './Inspector';
import { Lanes } from './Lanes';
import { Metrics } from './Metrics';
import { Network } from './network/Network';
import type { Selection } from './selection';
import { Timeline } from './Timeline';

type Tab = 'network' | 'conversation' | 'timeline' | 'metrics';
/** Replay skips over quiet stretches, so a one hour wait does not take an hour. */
const LONGEST_REPLAY_GAP = 1500;

export function Workspace({ missionId }: { missionId: string }) {
  const { project, missions, alerts, teams, route, go } = useData();
  const identities = useProjectAgents(project!.id);
  const summary = missions?.find((m) => m.id === missionId);
  const { events, partial, error } = useMissionEvents(
    project!.id,
    missionId,
    summary?.eventCount ?? 0,
  );
  const [tab, setTab] = useState<Tab>(route.tab ?? (route.eventId ? 'timeline' : 'network'));
  const [selection, setSelection] = useState<Selection>(() => {
    if (route.alertId) return { kind: 'alert', id: route.alertId };
    return route.eventId ? { kind: 'event', id: route.eventId } : null;
  });
  /** How many events are shown. null follows the live mission. */
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const now = useNow(1000);

  const total = events?.length ?? 0;
  const position = Math.min(cursor ?? total, total);
  const shown = useMemo(() => events?.slice(0, position) ?? [], [events, position]);
  // An identity supplies the name and role that are shown. The events keep what was reported.
  const named = useCallback(
    (agent: AgentView): AgentView => {
      const identity = identities.get(agent.id)?.identity;
      return identity
        ? { ...agent, name: identity.name, role: identity.role || agent.role }
        : agent;
    },
    [identities],
  );
  const view = useMemo(() => {
    const built = buildMissionView(shown);
    return { ...built, agents: built.agents.map(named) };
  }, [shown, named]);
  const everyone = useMemo(() => buildMissionView(events ?? []).agents.map(named), [events, named]);
  const avatars = useMemo(() => {
    const urls = new Map<string, string>();
    for (const [id, agent] of identities)
      if (agent.identity) urls.set(id, avatarUrl(agent.identity.avatar));
    return urls;
  }, [identities]);
  const [past, setPast] = useState<CollaborationPair[] | null>(null);
  const togglePast = () => {
    if (past) return setPast(null);
    api
      .get<CollaborationPair[]>(`${paths.project(project!.id)}/collaboration`)
      .then(setPast, () => setPast([]));
  };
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
  const seek = (next: number) => {
    setPlaying(false);
    setCursor(next);
  };
  // "Working" must not keep pulsing for a program that went silent, for example because it crashed.
  const silentFor = now - Date.parse(summary?.lastEventAt ?? events.at(-1)!.receivedAt);
  const quiet =
    !replaying &&
    view.status === 'running' &&
    silentFor >= project!.settings.monitor.stallSeconds * 1000;

  const goal = view.goal ?? summary?.goal ?? null;
  const title = summary ? missionTitle(summary) : missionId;
  const note = view.status === 'running' ? shown.findLast(isNote) : undefined;

  return (
    <div className="workspace">
      <header>
        <div>
          <button type="button" className="link" onClick={() => go({ page: 'missions' })}>
            Missions
          </button>
          <h1>{title}</h1>
          {goal !== title && (
            <p className="goal">{goal ?? 'This mission has not reported a goal.'}</p>
          )}
        </div>
        <div className="figures">
          {teams.length > 0 && summary && (
            <select
              aria-label="Team responsible for this mission"
              title="A label for people. It does not route work."
              value={summary.teamId ?? ''}
              onChange={(event) =>
                void api.request('PATCH', paths.mission(project!.id, missionId), {
                  teamId: event.target.value || null,
                })
              }
            >
              <option value="">No team</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          )}
          <StateBadge state={view.status} />
          <span>{formatDuration(end - start)}</span>
          <span>{plural(onlyAgents(view.agents).length, 'agent')}</span>
          <span>{plural(shown.length, 'event')}</span>
        </div>
      </header>
      <div className="notices">
        {partial && (
          <p className="notice">
            This mission has more than {formatCount(MAX_EVENTS)} events. Only the newest{' '}
            {formatCount(events.length)} are shown, so counts and states cover that part alone. An
            export from Settings has all of them.
          </p>
        )}
        <ClaudeCodeHides project={project!} events={events} />
      </div>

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
        {note && (
          <button
            type="button"
            className="now"
            title={messageLine(note)}
            onClick={() => setSelection({ kind: 'event', id: note.eventId })}
          >
            <b>{nameOf(note.agentId!)}:</b> {messageLine(note)}
          </button>
        )}
      </div>

      <div className="stage">
        {tab === 'network' && (
          <Network
            events={shown}
            view={view}
            everyone={everyone}
            alerts={missionAlerts}
            goal={goal}
            mode={!replaying ? 'live' : playing ? 'playing' : 'still'}
            now={now}
            pace={playing ? speed : 1}
            quiet={quiet}
            simulated={project!.isDemo}
            onSeek={seek}
            avatars={avatars}
            past={past}
            onTogglePast={togglePast}
            onOpenProfile={(agentId) => go({ page: 'agent', agentId })}
            {...shared}
          />
        )}
        {tab === 'conversation' && <Conversation events={shown} agents={everyone} {...shared} />}
        {tab === 'timeline' && (
          <Timeline events={shown} agents={everyone} alerts={missionAlerts} {...shared} />
        )}
        {tab === 'metrics' && <Metrics view={view} />}
      </div>

      <Inspector
        events={shown}
        view={view}
        alerts={missionAlerts}
        onOpenProfile={(agentId) => go({ page: 'agent', agentId })}
        {...shared}
      >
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
        onSeek={seek}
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
