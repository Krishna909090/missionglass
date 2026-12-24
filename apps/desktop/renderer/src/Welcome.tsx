import { useState } from 'react';
import { startDemo } from './actions';
import { useData } from './data';
import { ProjectDialog } from './ProjectDialog';
import { ErrorText, useAction } from './ui';

export function Welcome() {
  const { go, refresh } = useData();
  const [creating, setCreating] = useState<'overview' | 'connect' | null>(null);
  const { run, busy, error } = useAction();
  const { editor } = window.missionglass;
  return (
    <main className="welcome">
      <h1>Welcome to Missionglass</h1>
      <p className="lead">
        See what your AI agents say to each other, which tools they use, and where a mission goes
        wrong.
      </p>
      <dl>
        <div>
          <dt>What it sees</dt>
          <dd>Only what your own code sends, and Claude Code in a folder that you connect.</dd>
        </div>
        <div>
          <dt>What it cannot see</dt>
          <dd>
            Agents you have not connected, a provider’s internals, or a model’s hidden reasoning.
          </dd>
        </div>
        <div>
          <dt>Where your data goes</dt>
          <dd>
            Nowhere. It stays on this computer, there is no account, and this{' '}
            {editor ? 'tab' : 'window'} is blocked from the internet.
          </dd>
        </div>
      </dl>
      <div className="actions">
        {editor && (
          <button type="button" className="primary" onClick={() => editor.setUpFolder()}>
            Set up this folder
          </button>
        )}
        {editor && (
          <button type="button" onClick={() => editor.connectClaudeCode()}>
            Connect Claude Code
          </button>
        )}
        <button
          type="button"
          className={editor ? undefined : 'primary'}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await startDemo(go);
              await refresh();
            })
          }
        >
          Explore demo
        </button>
        <button type="button" onClick={() => setCreating('overview')}>
          Create project
        </button>
        <button type="button" onClick={() => setCreating('connect')}>
          Connect existing agents
        </button>
      </div>
      <p className="hint">
        {editor &&
          'Setting up installs the package in the folder you have open and records a first example. It asks before it changes anything. '}
        The demo is a simulated mission in its own workspace. Connecting agents creates a project
        first and then shows the setup steps.
      </p>
      <ErrorText text={error} />
      {creating && <ProjectDialog next={creating} onClose={() => setCreating(null)} />}
    </main>
  );
}
