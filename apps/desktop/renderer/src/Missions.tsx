import { useState } from 'react';
import type { MissionSummary } from '@missionglass/shared';
import { ClaudeCodeWaits } from './ClaudeCode';
import { useData, useNow } from './data';
import { formatCount, formatDuration, formatFull, missionTitle } from './format';
import { Empty, Segments, StateBadge } from './ui';

const RANGES = { all: Infinity, hour: 3_600_000, day: 86_400_000, week: 604_800_000 };

export function Missions() {
  const { missions, claudeCodeHere } = useData();
  const now = useNow(60_000);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<'all' | MissionSummary['status']>('all');
  const [range, setRange] = useState<keyof typeof RANGES>('all');
  const query = text.trim().toLowerCase();
  const shown = missions?.filter(
    (m) =>
      (status === 'all' || m.status === status) &&
      now - Date.parse(m.lastEventAt) <= RANGES[range] &&
      `${m.name ?? ''}\n${m.goal ?? ''}\n${m.id}`.toLowerCase().includes(query),
  );
  return (
    <div className="page">
      <header>
        <h1>Missions</h1>
      </header>
      <div className="filters">
        <input
          type="search"
          aria-label="Search missions"
          placeholder="Search name, goal or id"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Segments
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            ['all', 'All'],
            ['running', 'Running'],
            ['completed', 'Completed'],
            ['failed', 'Failed'],
          ]}
        />
        <select
          aria-label="Time range"
          value={range}
          onChange={(event) => setRange(event.target.value as keyof typeof RANGES)}
        >
          <option value="all">Any time</option>
          <option value="hour">Last hour</option>
          <option value="day">Last 24 hours</option>
          <option value="week">Last 7 days</option>
        </select>
      </div>
      {missions?.length === 0 && claudeCodeHere ? (
        <ClaudeCodeWaits />
      ) : shown?.length === 0 ? (
        <Empty title={missions?.length ? 'No mission matches' : 'No missions yet'}>
          <p>
            {missions?.length
              ? 'Try another search, status or time range.'
              : 'A mission appears here as soon as a connected agent sends its first event.'}
          </p>
        </Empty>
      ) : (
        <MissionTable missions={shown ?? []} />
      )}
    </div>
  );
}

export function MissionTable({ missions }: { missions: MissionSummary[] }) {
  const { go } = useData();
  const now = useNow(1000);
  return (
    <div className="table">
      <table>
        <thead>
          <tr>
            <th>Mission</th>
            <th>Status</th>
            <th>Started</th>
            <th className="num">Duration</th>
            <th className="num">Agents</th>
            <th className="num">Events</th>
            <th className="num">Open alerts</th>
          </tr>
        </thead>
        <tbody>
          {missions.map((m) => (
            <tr key={m.id}>
              <td>
                <button
                  type="button"
                  className="link"
                  title={m.goal ?? m.id}
                  onClick={() => go({ page: 'mission', missionId: m.id })}
                >
                  {missionTitle(m)}
                </button>
              </td>
              <td>
                <StateBadge state={m.status} />
              </td>
              <td>{formatFull(m.startedAt)}</td>
              <td className="num">
                {formatDuration(
                  (m.endedAt ? Date.parse(m.endedAt) : now) - Date.parse(m.startedAt),
                )}
              </td>
              <td className="num">{formatCount(m.agentCount)}</td>
              <td className="num">{formatCount(m.eventCount)}</td>
              <td className="num">{m.openAlertCount || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
