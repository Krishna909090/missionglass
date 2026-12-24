import { useEffect, useState } from 'react';
import { claudeCodeSettings, SETTINGS_FILE } from '@missionglass/claude-code/settings';
import type { Project, ServerStatus } from '@missionglass/shared';
import { api, paths } from './api';
import { ClaudeCodeKeeps, ClaudeCodeStart, ClaudeCodeWaits } from './ClaudeCode';
import { useData } from './data';
import {
  TRACING_SETUPS,
  tracingEnvironment,
  type TracedFramework,
  type TracingSetup,
} from './tracing-setups';
import { Ago, Code, DangerButton, Empty, ErrorText, Segments } from './ui';

const KEY_PLACEHOLDER = '<your project key>';

const WAYS = [
  ['node', 'Node.js'],
  ['python', 'Python'],
  ['langgraph', 'LangGraph or LangChain'],
  ['opentelemetry', 'Other frameworks (OpenTelemetry)'],
  ['claude-code', 'Claude Code'],
  ['http', 'HTTP'],
] as const;

export function Connect() {
  const { project, claudeCodeHere, freshKeys, keepKey, refresh, go } = useData();
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setWay] = useState<(typeof WAYS)[number][0] | null>(null);
  const way = chosen ?? (claudeCodeHere ? 'claude-code' : 'node');
  const done = claudeCodeHere && way === 'claude-code';
  const [framework, setFramework] = useState<TracedFramework | 'other'>('openai-agents');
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

  const { editor } = window.missionglass;
  const key = freshKeys[project.id];
  const { endpoint } = status;
  const setup: TracingSetup | undefined =
    framework === 'other' ? undefined : TRACING_SETUPS[framework];
  const environment =
    way === 'opentelemetry'
      ? tracingEnvironment(
          endpoint,
          key ?? KEY_PLACEHOLDER,
          setup,
          project.settings.capture.messageContent,
        )
      : way === 'claude-code'
        ? claudeCodeSettings(endpoint, key ?? KEY_PLACEHOLDER)
        : [
            `MISSIONGLASS_ENDPOINT=${endpoint}`,
            `MISSIONGLASS_PROJECT_ID=${project.id}`,
            `MISSIONGLASS_API_KEY=${key ?? KEY_PLACEHOLDER}`,
          ].join('\n');

  return (
    <div className="page narrow">
      <header>
        <h1>Connect agents</h1>
        <p>Your code sends the events. Missionglass cannot see an agent you have not connected.</p>
      </header>
      {done && project.missionCount === 0 && <ClaudeCodeWaits />}
      {editor && !done && (
        <div className="offer">
          <p>
            Missionglass can do all of this for the folder you have open, in a project of its own.
          </p>
          <div className="actions start">
            <button
              type="button"
              className={way === 'claude-code' ? undefined : 'primary'}
              onClick={() => editor.setUpFolder()}
            >
              Set up this folder
            </button>
            <button
              type="button"
              className={way === 'claude-code' ? 'primary' : undefined}
              onClick={() => editor.connectClaudeCode()}
            >
              Connect Claude Code
            </button>
          </div>
        </div>
      )}
      <ConnectionStatus project={project} />
      <Segments label="Way to connect" value={way} onChange={setWay} options={WAYS} />
      {way === 'opentelemetry' && (
        <label className="field">
          What your agents are built with
          <select
            value={framework}
            onChange={(event) => setFramework(event.target.value as typeof framework)}
          >
            {Object.entries(TRACING_SETUPS).map(([id, { name }]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="other">Something else</option>
          </select>
        </label>
      )}

      <ol className="steps">
        {way === 'claude-code' && <ClaudeCodeKeeps project={project} />}
        {!done && (
          <li>
            <h2>{way === 'claude-code' ? 'Save this file' : 'Set the project key'}</h2>
            {way === 'claude-code' && (
              <p>
                Put it into the folder you work in, under this name. If the file exists, add the
                “hooks” part to it. Claude Code then reports each step to this computer only.
              </p>
            )}
            {key ? (
              <p>
                Copy this now. The key is shown only until you close Missionglass, because only a
                hash of it is stored. Keep it out of source control.
              </p>
            ) : (
              <p>
                This project’s key starts with <code>{project.keyPrefix}</code> and cannot be shown
                again. If you no longer have it, make a new one.
              </p>
            )}
            <Code label={way === 'claude-code' ? SETTINGS_FILE : '.env'} text={environment} />
            <DangerButton
              label="Make a new key"
              title="Replace the project key?"
              explanation={`Programs that use the current key can no longer send events until you give them the new one.${claudeCodeHere ? ' Claude Code in the open folder gets it by itself.' : ''}`}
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
        )}
        {done ? null : way === 'node' ? (
          <NodeSteps project={project} />
        ) : way === 'python' || way === 'langgraph' ? (
          <PythonSteps project={project} langGraph={way === 'langgraph'} />
        ) : way === 'opentelemetry' ? (
          <TracingSteps project={project} setup={setup} />
        ) : way === 'claude-code' ? (
          <ClaudeCodeStart />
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

function NodeSteps({ project }: { project: Project }) {
  const { messageContent, toolInputs, toolOutputs } = project.settings.capture;
  return (
    <>
      <li>
        <h2>Install the SDK in your agent’s project</h2>
        <p>It needs Node.js 20.12 or later.</p>
        <Code label="Terminal" text="npm install missionglass" />
      </li>
      <CheckStep command="npx missionglass-check" />
      <RecordStep
        project={project}
        label="TypeScript"
        text={nodeSnippet({ messageContent, toolInputs, toolOutputs })}
      />
    </>
  );
}

function PythonSteps({ project, langGraph }: { project: Project; langGraph: boolean }) {
  return (
    <>
      <li>
        <h2>Install the SDK in your agent’s environment</h2>
        <p>
          It needs Python {langGraph ? '3.11' : '3.10'} or later. Turn on your virtual environment
          first, if you use one.
        </p>
        <Code
          label="Terminal"
          text={langGraph ? 'pip install "missionglass>=0.2.0"' : 'pip install missionglass'}
        />
      </li>
      <CheckStep command="missionglass-check" />
      <RecordStep
        project={project}
        label="Python"
        text={langGraph ? langGraphSnippet(project) : pythonSnippet(project)}
      />
    </>
  );
}

function TracingSteps({ project, setup }: { project: Project; setup: TracingSetup | undefined }) {
  const { messageContent } = project.settings.capture;
  return (
    <>
      {setup ? (
        <>
          <li>
            <h2>Install OpenTelemetry in your agent’s project</h2>
            <Code label="Terminal" text={setup.install} />
          </li>
          <li>
            <h2>Turn on tracing</h2>
            <Code label={setup.language} text={setup.code(messageContent)} />
          </li>
        </>
      ) : (
        <li>
          <h2>Send traces</h2>
          <p>
            Start your program with these settings. Missionglass takes traces of agents, model calls
            and tools from any OpenTelemetry exporter that sends them over HTTP. It does not take
            gRPC, metrics or logs.
          </p>
        </li>
      )}
      <li>
        <h2>Run your agents</h2>
        <p>
          Each run becomes a mission. OpenTelemetry reports a step when it has ended, so a long step
          appears late.{' '}
          {messageContent
            ? 'This project keeps message text.'
            : 'This project keeps metadata only: texts that arrive are dropped and never stored. To read messages here, turn on message text in Settings first.'}
        </p>
      </li>
    </>
  );
}

function CheckStep({ command }: { command: string }) {
  return (
    <li>
      <h2>Check the connection</h2>
      <p>
        Run this in the folder with your <code>.env</code> file. It sends no event, and “Last
        connection check” above changes when it works.
      </p>
      <Code label="Terminal" text={command} />
    </li>
  );
}

function RecordStep(props: { project: Project; label: string; text: string }) {
  return (
    <li>
      <h2>Record what your agents do</h2>
      <p>
        {props.project.settings.capture.messageContent
          ? 'This project keeps message text, and the snippet turns it on in the SDK too.'
          : 'This project keeps metadata only. To read messages here, turn on message text in Settings and in the snippet.'}
      </p>
      <Code label={props.label} text={props.text} />
    </li>
  );
}

const nodeSnippet = (capture: object) => `import { Missionglass } from 'missionglass';

// Start your program with: node --env-file=.env
const glass = new Missionglass({
  capture: ${JSON.stringify(capture, null, 2).replaceAll('"', '').replaceAll('\n', '\n  ')},
});

await glass.startMission({ goal: 'What your agents should achieve' });
await glass.registerAgent({ id: 'planner', name: 'Planner', role: 'Plans the work' });
await glass.registerAgent({ id: 'writer', name: 'Writer', role: 'Does the work' });

// Next to the code that passes a message on:
await glass.message({ from: 'planner', to: 'writer', message: text });

// Around a tool call, to record its duration and outcome:
const result = await glass.tool(
  { agentId: 'writer', toolName: 'search', input: query },
  () => search(query),
);

await glass.completeMission();
await glass.close();`;

const pythonBoolean = (value: boolean) => (value ? 'True' : 'False');

const pythonSnippet = ({ settings: { capture } }: Project) => `from missionglass import Missionglass

with Missionglass(
    env_file=".env",
    capture_messages=${pythonBoolean(capture.messageContent)},
    capture_tool_inputs=${pythonBoolean(capture.toolInputs)},
    capture_tool_outputs=${pythonBoolean(capture.toolOutputs)},
) as glass:
    glass.start_mission("What your agents should achieve")
    glass.register_agent("planner", name="Planner", role="Plans the work")
    glass.register_agent("writer", name="Writer", role="Does the work")

    # Next to the code that passes a message on:
    glass.message("planner", "writer", text)

    # Around a tool call, to record its duration and outcome:
    with glass.tool("writer", "search", input=query) as call:
        call.output = search(query)

    glass.complete_mission()`;

const langGraphSnippet = ({ settings: { capture } }: Project) => `import missionglass.langgraph

# Once, before your agents run. Every run after this becomes a mission.
missionglass.langgraph.connect(
    env_file=".env",
    capture_messages=${pythonBoolean(capture.messageContent)},
    capture_tool_inputs=${pythonBoolean(capture.toolInputs)},
    capture_tool_outputs=${pythonBoolean(capture.toolOutputs)},
)`;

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
