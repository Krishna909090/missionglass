import { useState } from 'react';
import type { Project } from '@missionglass/shared';
import { api } from './api';
import { useData } from './data';
import { Dialog, ErrorText, useAction } from './ui';

export function ProjectDialog({
  onClose,
  next = 'connect',
}: {
  onClose: () => void;
  next?: 'overview' | 'connect';
}) {
  const { go, keepKey, refresh } = useData();
  const [name, setName] = useState('');
  const [capture, setCapture] = useState(false);
  const { run, busy, error } = useAction();

  const create = () =>
    run(async () => {
      const { project, key } = await api.request<{ project: Project; key: string }>(
        'POST',
        '/api/projects',
        { name, captureMessageContent: capture },
      );
      keepKey(project.id, key);
      await refresh();
      go({ page: next, projectId: project.id });
      onClose();
    });

  return (
    <Dialog title="New project" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <label className="field">
          Name
          <input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Checkout agents"
          />
        </label>
        <fieldset>
          <legend>What should this project keep?</legend>
          <label className="choice">
            <input
              type="radio"
              name="capture"
              checked={!capture}
              onChange={() => setCapture(false)}
            />
            <span>
              <b>Metadata only</b>
              Who did what and when, tool names, durations and errors. You will not be able to read
              the messages.
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="capture"
              checked={capture}
              onChange={() => setCapture(true)}
            />
            <span>
              <b>Metadata and message text</b>
              Messages between agents are stored unencrypted on this computer. Recognisable secrets
              are replaced first, but not every secret can be recognised.
            </span>
          </label>
        </fieldset>
        <ErrorText text={error} />
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !name.trim()}>
            Create project
          </button>
        </div>
      </form>
    </Dialog>
  );
}
