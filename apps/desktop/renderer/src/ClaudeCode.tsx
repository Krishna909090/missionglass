import { FITTING } from '@missionglass/claude-code/settings';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import type { Project } from '@missionglass/shared';
import { useMemo } from 'react';
import { api, paths } from './api';
import { useData } from './data';
import { Code, Empty, ErrorText, useAction } from './ui';

/** Before the first mission. Nothing is missing, so there is nothing to create or to set up. */
export function ClaudeCodeWaits() {
  return (
    <Empty title="Claude Code is connected">
      <p>
        Send Claude Code a message in the folder you have open. It then appears here by itself, with
        its helpers. What it did before you connected it is not shown.
      </p>
    </Empty>
  );
}

function ShowAll({ project, className }: { project: Project; className: string }) {
  const { refresh } = useData();
  const { run, busy, error } = useAction();
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await api.request('PATCH', paths.project(project.id), FITTING);
            await refresh();
          })
        }
      >
        Show files and commands
      </button>
      <ErrorText text={error} />
    </>
  );
}

/** Why a task of Claude Code shows so little, for people who chose to keep names and times only. */
export function ClaudeCodeHides({ project, events }: { project: Project; events: StoredEvent[] }) {
  const hides = useMemo(
    () => events.some((e) => e.framework === 'claude-code' && e.payload?.withheld?.length),
    [events],
  );
  if (!hides) return null;
  const { messageContent, toolInputs, toolOutputs } = project.settings.capture;
  if (messageContent && toolInputs && toolOutputs)
    return (
      <p className="names-only">
        <b>Steps without texts were recorded with names and times only.</b> What was not kept cannot
        be shown later. New steps show everything.
      </p>
    );
  return (
    <div className="names-only">
      <p>
        <b>You see names and times only.</b> To read messages, commands and changed files, let this
        project keep them. They stay on this computer, unencrypted, and include parts of your code.
      </p>
      <ShowAll project={project} className="small" />
    </div>
  );
}

export function ClaudeCodeKeeps({ project }: { project: Project }) {
  const { capture, monitor } = project.settings;
  const fits =
    capture.messageContent &&
    capture.toolInputs &&
    capture.toolOutputs &&
    monitor.stallSeconds >= FITTING.monitor.stallSeconds;
  return (
    <li>
      <h2>Choose what to see</h2>
      <p>
        To show your messages, changed files and commands, this project has to keep texts and what
        goes into and comes out of tools. That includes parts of your code. It stays on this
        computer, unencrypted. Without it, you only see which tools were used and when.
      </p>
      {fits ? (
        <p role="status">
          <b>This project keeps them.</b> You can change that in Settings.
        </p>
      ) : (
        <ShowAll project={project} className="primary" />
      )}
    </li>
  );
}

export function ClaudeCodeStart() {
  return (
    <li>
      <h2>Give Claude Code a task</h2>
      <p>
        Start a new session in that folder, in the terminal or in your editor, and work as you
        always do. Each message you send becomes a mission. If Missionglass is closed, Claude Code
        works as before, and nothing is recorded.
      </p>
      <Code label="For example" text="Explain what this project does in two sentences." />
    </li>
  );
}
