import { domAnimation, LazyMotion, MotionConfig } from 'motion/react';
import { useState } from 'react';
import { api } from './api';
import { DataProvider, useAppData, useData, useNow, type Page } from './data';
import { projectLabel } from './format';
import { startDemo } from './actions';
import { Alerts } from './Alerts';
import { Connect } from './Connect';
import { Missions } from './Missions';
import { Overview } from './Overview';
import { ProjectDialog } from './ProjectDialog';
import { Settings } from './Settings';
import { Welcome } from './Welcome';
import { Workspace } from './mission/Workspace';
import { Office } from './office/Office';
import { useAction } from './ui';
import { Directory } from './workforce/Directory';
import { Profile } from './workforce/Profile';
import { Teams } from './workforce/Teams';
import './workforce/workforce.css';

export function App() {
  const data = useAppData();
  return (
    <DataProvider value={data}>
      <LazyMotion features={domAnimation} strict>
        <MotionConfig reducedMotion="user">
          <Shell />
        </MotionConfig>
      </LazyMotion>
    </DataProvider>
  );
}

function Shell() {
  const { connection, projects, project, route } = useData();
  if (connection === 'failed') return <ServerFailed />;
  if (!projects)
    return (
      <main className="splash" aria-busy>
        <p>Starting the local server…</p>
      </main>
    );
  if (!project) return <Welcome />;

  return (
    <div className="shell">
      <Sidebar />
      <main>
        {project.isDemo && <DemoBanner />}
        {route.page === 'office' && <Office />}
        {route.page === 'overview' && <Overview />}
        {route.page === 'missions' && <Missions key={project.id} />}
        {route.page === 'mission' && route.missionId && (
          <Workspace
            key={[project.id, route.missionId, route.alertId, route.eventId, route.tab].join('/')}
            missionId={route.missionId}
          />
        )}
        {route.page === 'agents' && <Directory key={project.id} />}
        {route.page === 'agent' && route.agentId && (
          <Profile
            key={`${project.id}/${route.agentId}`}
            projectId={project.id}
            agentId={route.agentId}
          />
        )}
        {route.page === 'teams' && <Teams />}
        {route.page === 'alerts' && <Alerts key={project.id} />}
        {route.page === 'connect' && <Connect key={project.id} />}
        {route.page === 'settings' && <Settings key={project.id} />}
      </main>
    </div>
  );
}

const NAV: [Page, string][] = [
  ['office', 'Office'],
  ['overview', 'Overview'],
  ['missions', 'Missions'],
  ['agents', 'Agents'],
  ['teams', 'Teams'],
  ['alerts', 'Alerts'],
  ['connect', 'Connect agents'],
  ['settings', 'Settings'],
];

function Sidebar() {
  const { projects, project, route, go, connection } = useData();
  const [creating, setCreating] = useState(false);
  const now = useNow(30_000);
  const current =
    route.page === 'mission' ? 'missions' : route.page === 'agent' ? 'agents' : route.page;
  return (
    <aside>
      <div className="brand">Missionglass</div>
      <label className="project-picker">
        <span>Project</span>
        <select
          value={project?.id}
          onChange={(event) => go({ page: 'office', projectId: event.target.value })}
        >
          {projects?.map((p) => (
            <option key={p.id} value={p.id}>
              {projectLabel(p, projects, now)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="small" onClick={() => setCreating(true)}>
        New project
      </button>
      <nav>
        {NAV.map(([page, label]) => (
          <button
            key={page}
            type="button"
            aria-current={current === page ? 'page' : undefined}
            onClick={() => go({ page })}
          >
            {label}
            {page === 'alerts' && !!project?.openAlertCount && (
              <span className="count" aria-label={`${project.openAlertCount} open`}>
                {project.openAlertCount}
              </span>
            )}
          </button>
        ))}
      </nav>
      <p className="health" data-connection={connection} role="status">
        <i aria-hidden />
        {connection === 'live' ? 'Local server running' : 'Reconnecting to the local server…'}
      </p>
      {creating && <ProjectDialog onClose={() => setCreating(false)} />}
    </aside>
  );
}

function DemoBanner() {
  const { editor } = window.missionglass;
  const { route, go } = useData();
  const { run, busy, error } = useAction();
  return (
    <div className="demo-banner">
      <strong>Simulated data</strong>
      <span>
        {error ?? 'A script plays this mission. No agent is running and no model is called.'}
      </span>
      <button
        type="button"
        className="small"
        disabled={busy}
        onClick={() =>
          void run(() => startDemo(go, route.page === 'mission' ? 'mission' : 'office'))
        }
      >
        Play again
      </button>
      {editor && (
        <button type="button" className="small" onClick={() => editor.setUpFolder()}>
          Set up this folder
        </button>
      )}
    </div>
  );
}

function ServerFailed() {
  return (
    <main className="splash">
      <h1>The local server did not start</h1>
      <p>{api.failure}</p>
      <p>Your data is still on this computer.</p>
      <div className="actions">
        <button type="button" onClick={() => void window.missionglass.showDataFolder()}>
          Show data folder
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => void window.missionglass.restartBackend()}
        >
          Try again
        </button>
      </div>
    </main>
  );
}
