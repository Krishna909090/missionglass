import { useData } from './data';
import { formatCount, formatDuration, missionTitle, plural } from './format';
import { MissionTable } from './Missions';
import { Ago, Empty, SeverityMark, StateBadge } from './ui';

export function Overview() {
  const { project, missions, alerts, go } = useData();
  if (!project) return null;
  const running = missions?.filter((m) => m.status === 'running') ?? [];
  const failed = missions?.filter((m) => m.status === 'failed') ?? [];
  const finished = missions?.filter((m) => m.endedAt) ?? [];
  const durations = finished
    .map((m) => Date.parse(m.endedAt!) - Date.parse(m.startedAt))
    .sort((a, b) => a - b);
  const median = durations[Math.floor((durations.length - 1) / 2)];
  const open = alerts.filter((a) => a.projectId === project.id && a.status === 'open').slice(0, 5);

  return (
    <div className="page">
      <header>
        <h1>{project.name}</h1>
        <p>
          {project.lastEventAt ? (
            <>
              Last event <Ago at={project.lastEventAt} />
            </>
          ) : (
            'No event has arrived yet'
          )}
        </p>
      </header>

      {missions?.length === 0 ? (
        <Empty title="No missions yet">
          <p>A mission appears here as soon as a connected agent sends its first event.</p>
          <button type="button" className="primary" onClick={() => go({ page: 'connect' })}>
            Connect agents
          </button>
        </Empty>
      ) : (
        <>
          <dl className="stats">
            <div>
              <dt>Running missions</dt>
              <dd>{formatCount(running.length)}</dd>
            </div>
            <div>
              <dt>Agents in running missions</dt>
              <dd>{formatCount(running.reduce((n, m) => n + m.agentCount, 0))}</dd>
            </div>
            <div>
              <dt>Failed missions</dt>
              <dd>{formatCount(failed.length)}</dd>
            </div>
            <div>
              <dt>Median duration</dt>
              <dd>{median === undefined ? '–' : formatDuration(median)}</dd>
            </div>
            <div>
              <dt>Events stored</dt>
              <dd>{formatCount(project.eventCount)}</dd>
            </div>
          </dl>

          {running.length > 0 && (
            <section>
              <h2>Running now</h2>
              <ul className="cards">
                {running.slice(0, 6).map((mission) => (
                  <li key={mission.id}>
                    <button
                      type="button"
                      onClick={() => go({ page: 'mission', missionId: mission.id })}
                    >
                      <StateBadge state={mission.status} />
                      <strong>{missionTitle(mission)}</strong>
                      <span>
                        {plural(mission.agentCount, 'agent')}, last event{' '}
                        <Ago at={mission.lastEventAt} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h2>Open alerts</h2>
            {open.length === 0 ? (
              <p className="hint">None. AgentRadar checks each mission as its events arrive.</p>
            ) : (
              <ul className="rows">
                {open.map((alert) => (
                  <li key={alert.id}>
                    <button
                      type="button"
                      onClick={() =>
                        go({ page: 'mission', missionId: alert.missionId, alertId: alert.id })
                      }
                    >
                      <SeverityMark severity={alert.severity} />
                      <span className="grow">{alert.title}</span>
                      <Ago at={alert.updatedAt} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2>Recent missions</h2>
            <MissionTable missions={missions?.slice(0, 8) ?? []} />
          </section>
        </>
      )}
    </div>
  );
}
