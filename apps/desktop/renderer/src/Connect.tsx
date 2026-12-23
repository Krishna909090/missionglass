import { useEffect, useState } from 'react';
import type { Project, ServerStatus } from '@agentradar/shared';
import { api, paths } from './api';
import { useData } from './data';
import { Ago, Code, DangerButton, Empty, ErrorText, Segments } from './ui';

const KEY_PLACEHOLDER = '<your project key>';

export function Connect() {
  const { project, freshKeys, keepKey, refresh, go } = useData();
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState<'node' | 'http'>('node');
  useEffect(() => {
    api.get<ServerStatus>('/api/status').then(setStatus, (e: Error) => setError(e.message));
  }, []);
  if (!project) return null;
  if (project.isDemo)
    return (
      <div className="page">
        <Empty title="The demo workspace takes no real events">
          <p>Create a project with “New project” to connect your own agents.</p>
        </Empty>
      </div>
    );

  // People copy these steps straight away, so they only appear once every value in them is known.
  if (!status)
    return (
      <div className="page narrow" aria-busy={!error}>
        {error ? <ErrorText text={error} /> : <p>Preparing the setup steps…</p>}
      </div>
    );

  const key = freshKeys[project.id];
  const { endpoint, sdkPackage } = status;
  const environment = [
    `AGENTRADAR_ENDPOINT=${endpoint}`,
    `AGENTRADAR_PROJECT_ID=${project.id}`,
    `AGENTRADAR_API_KEY=${key ?? KEY_PLACEHOLDER}`,
  ].join('\n');

  return (
    <div className="page narrow">
      <header>
        <h1>Connect agents</h1>
        <p>Your code sends the events. AgentRadar cannot see an agent you have not connected.</p>
      </header>
      <ConnectionStatus project={project} />
      <Segments
        label="Language"
        value={language}
        onChange={setLanguage}
        options={[
          ['node', 'Node.js or TypeScript'],
          ['http', 'Any language over HTTP'],
        ]}
      />

      <ol className="steps">
        <li>
          <h2>Set the project key</h2>
          {key ? (
            <p>
              Copy this now. The key is shown only until you close AgentRadar, because only a hash
              of it is stored. Keep it out of source control.
            </p>
          ) : (
            <p>
              This project’s key starts with <code>{project.keyPrefix}</code> and cannot be shown
              again. If you no longer have it, make a new one.
            </p>
          )}
          <Code label=".env" text={environment} />
          <DangerButton
            label="Make a new key"
            title="Replace the project key?"
            explanation="Programs that use the current key can no longer send events until you give them the new one."
            action={async () => {
              const result = await api.request<{ key: string }>(
                'POST',
                `${paths.project(project.id)}/key`,
              );
              keepKey(project.id, result.key);
              await refresh();
            }}
          />
        </li>
        {language === 'node' ? (
          <NodeSteps project={project} sdkPackage={sdkPackage} />
        ) : (
          <li>
            <h2>Send events</h2>
            <p>
              Post up to 100 events at a time. Each event needs its own id; sending the same id
              twice is safe.
            </p>
            <Code label="Shell" text={curlSnippet(endpoint, project.id, key)} />
          </li>
        )}
      </ol>
      {project.missionCount > 0 && (
        <button type="button" className="primary" onClick={() => go({ page: 'missions' })}>
          Open missions
        </button>
      )}
    </div>
  );
}

function ConnectionStatus({ project }: { project: Project }) {
  return (
    <dl className="connection" role="status">
      <div>
        <dt>Last event</dt>
        <dd>{project.lastEventAt ? <Ago at={project.lastEventAt} /> : 'None received yet'}</dd>
      </div>
      <div>
        <dt>Last connection check</dt>
        <dd>{project.lastPingAt ? <Ago at={project.lastPingAt} /> : 'None received yet'}</dd>
      </div>
    </dl>
  );
}

function NodeSteps({ project, sdkPackage }: { project: Project; sdkPackage: string | null }) {
  const { messageContent, toolInputs, toolOutputs } = project.settings.capture;
  return (
    <>
      <li>
        <h2>Install the SDK in your agent’s project</h2>
        {sdkPackage ? (
          <>
            <p>
              The SDK comes with this app and is not on npm yet, so it installs from a file. It
              needs Node.js 20.12 or later.
            </p>
            <Code label="Terminal" text={`npm install "${sdkPackage}"`} />
          </>
        ) : (
          <p>
            This build does not include the SDK package. Run “pnpm build” in the AgentRadar source.
          </p>
        )}
      </li>
      <li>
        <h2>Check the connection</h2>
        <p>
          Run this in the folder with your <code>.env</code> file. It sends no event, and “Last
          connection check” above changes when it works.
        </p>
        <Code label="Terminal" text="npx agentradar-check" />
      </li>
      <li>
        <h2>Record what your agents do</h2>
        <p>
          {messageContent
            ? 'This project keeps message text, and the snippet turns it on in the SDK too.'
            : 'This project keeps metadata only. To read messages here, turn on message text in Settings and in the snippet.'}
        </p>
        <Code label="TypeScript" text={nodeSnippet({ messageContent, toolInputs, toolOutputs })} />
      </li>
    </>
  );
}

const nodeSnippet = (capture: object) => `import { AgentRadar } from '@agentradar/sdk';

// Start your program with: node --env-file=.env
const radar = new AgentRadar({
  capture: ${JSON.stringify(capture, null, 2).replaceAll('"', '').replaceAll('\n', '\n  ')},
});

await radar.startMission({ goal: 'What your agents should achieve' });
await radar.registerAgent({ id: 'planner', name: 'Planner', role: 'Plans the work' });
await radar.registerAgent({ id: 'writer', name: 'Writer', role: 'Does the work' });

// Next to the code that passes a message on:
await radar.message({ from: 'planner', to: 'writer', message: text });

// Around a tool call, to record its duration and outcome:
const result = await radar.tool(
  { agentId: 'writer', toolName: 'search', input: query },
  () => search(query),
);

await radar.completeMission();
await radar.close();`;

const curlSnippet = (endpoint: string, projectId: string, key = KEY_PLACEHOLDER) =>
  `curl ${endpoint}/v1/events \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "events": [{
      "schemaVersion": "1.0",
      "eventId": "'$(uuidgen)'",
      "eventType": "mission.started",
      "occurredAt": "'$(date -u +%Y-%m-%dT%H:%M:%SZ)'",
      "projectId": "${projectId}",
      "missionId": "my-first-mission",
      "payload": { "goal": "What your agents should achieve" }
    }]
  }'`;
