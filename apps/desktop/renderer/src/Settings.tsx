import { useEffect, useState, type ReactNode } from 'react';
import type {
  AuditEntry,
  CapturePolicy,
  MonitorConfig,
  ServerStatus,
  UpdateProject,
} from '@missionglass/shared';
import { api, paths } from './api';
import { useData } from './data';
import { formatBytes, formatCount, formatFull } from './format';
import { applyTheme, savedTheme, type Theme } from './theme';
import { DangerButton, ErrorText, Segments, useAction } from './ui';

type Toggle = Exclude<keyof CapturePolicy, 'attributeAllowlist'>;

const CONTENT: [Toggle, string, string][] = [
  ['messageContent', 'Message text', 'What agents write to each other.'],
  [
    'toolInputs',
    'Tool inputs',
    'Arguments passed to tools. They often contain file contents or queries.',
  ],
  ['toolOutputs', 'Tool outputs', 'What tools return.'],
];
const REDACTION: [Toggle, string, string][] = [
  [
    'redactSecrets',
    'Secrets',
    'API keys, tokens, passwords, private keys and credentials in URLs.',
  ],
  ['redactCards', 'Payment card numbers', 'Numbers that pass the card checksum.'],
  ['redactEmails', 'Email addresses', ''],
  ['redactPhones', 'Phone numbers', 'Works best for North American formats.'],
];
const LIMITS: [keyof MonitorConfig, string, string][] = [
  ['repeatThreshold', 'Repeats before an alert', 'times'],
  ['repeatWindowSeconds', 'Repeats must happen within', 'seconds'],
  ['toolFailureThreshold', 'Tool failures in a row', 'times'],
  ['retryThreshold', 'Attempts at the same tool call', 'attempts'],
  ['handoffCycleThreshold', 'Rounds of a circular handoff', 'rounds'],
  ['stallSeconds', 'Silence before a stall alert', 'seconds'],
  ['missionTimeoutSeconds', 'Longest expected mission', 'seconds'],
  ['cooldownSeconds', 'Quiet time after you dismiss an alert', 'seconds'],
];

export function Settings() {
  const { project, refresh } = useData();
  const { run, busy, error } = useAction();
  if (!project) return null;
  const { capture, monitor, retentionDays } = project.settings;
  const save = (changes: UpdateProject) =>
    void run(async () => {
      await api.request('PATCH', paths.project(project.id), changes);
      await refresh();
    });
  const toggles = (items: [Toggle, string, string][]) =>
    items.map(([key, label, hint]) => (
      <label key={key} className="choice">
        <input
          type="checkbox"
          checked={capture[key]}
          disabled={busy}
          onChange={(event) => save({ capture: { [key]: event.target.checked } })}
        />
        <span>
          <b>{label}</b>
          {hint}
        </span>
      </label>
    ));

  return (
    <div className="page narrow">
      <header>
        <h1>Settings</h1>
      </header>
      <ErrorText text={error} />

      {project.isDemo ? (
        <p className="hint">
          The demo workspace has fixed settings. Its data can be deleted below.
        </p>
      ) : (
        <>
          <Section
            title="What this project keeps"
            note="Applies to events that arrive from now on."
          >
            {toggles(CONTENT)}
            <p className="hint">
              Each switch must also be on in the SDK. Mission goals, agent names, tool names,
              attributes and error messages are always kept.
            </p>
          </Section>

          <Section
            title="Replace before storing"
            note="Pattern matching. It catches common formats and can miss others."
          >
            {toggles(REDACTION)}
            <SavedInput
              label="Keep only these attributes"
              hint="Names separated by commas. Leave empty to keep all."
              value={capture.attributeAllowlist?.join(', ') ?? ''}
              onSave={(text) => {
                const names = text
                  .split(',')
                  .map((n) => n.trim())
                  .filter(Boolean);
                save({ capture: { attributeAllowlist: names.length ? names : null } });
              }}
            />
          </Section>

          <Section title="How long events are kept">
            <select
              aria-label="How long events are kept"
              value={retentionDays ?? ''}
              disabled={busy}
              onChange={(event) =>
                save({ retentionDays: event.target.value ? Number(event.target.value) : null })
              }
            >
              {[1, 7, 30, 90, 365].map((days) => (
                <option key={days} value={days}>
                  {days === 1 ? '1 day' : `${days} days`}
                </option>
              ))}
              <option value="">Until I delete them</option>
            </select>
            <p className="hint">
              A shorter period deletes older events immediately. After that, Missionglass checks
              every hour while it is open.
            </p>
          </Section>

          <Section title="When to raise an alert">
            <div className="grid">
              {LIMITS.map(([key, label, unit]) => (
                <SavedInput
                  key={key}
                  label={label}
                  unit={unit}
                  number
                  value={String(monitor[key])}
                  onSave={(text) => save({ monitor: { [key]: Number(text) } })}
                />
              ))}
            </div>
          </Section>
        </>
      )}

      <Section title="This project’s data">
        <div className="actions start">
          <button
            type="button"
            onClick={() =>
              void run(() =>
                api.download(`${paths.project(project.id)}/export`, `${project.id}.ndjson`),
              )
            }
          >
            Export
          </button>
          <DangerButton
            label="Delete project"
            title={`Delete “${project.name}”?`}
            explanation={`This permanently deletes ${formatCount(project.eventCount)} events and all missions, alerts and notes in this project. Its key stops working.`}
            action={() => api.request('DELETE', paths.project(project.id))}
          />
        </div>
      </Section>
      <AppSettings />
    </div>
  );
}

function AppSettings() {
  const { project } = useData();
  const inEditor = !!window.missionglass.editor;
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    Promise.all([api.get<ServerStatus>('/api/status'), api.get<AuditEntry[]>('/api/audit')]).then(
      ([nextStatus, nextAudit]) => {
        setStatus(nextStatus);
        setAudit(nextAudit);
      },
      (problem: Error) => setError(problem.message),
    );
  }, [project]);
  return (
    <>
      {!inEditor && (
        <Section title="Appearance">
          <Segments
            label="Theme"
            value={theme}
            onChange={(next) => {
              applyTheme(next);
              setTheme(next);
            }}
            options={[
              ['dark', 'Dark'],
              ['light', 'Light'],
              ['system', 'Match system'],
            ]}
          />
        </Section>
      )}

      <Section title="Local server and storage">
        <ErrorText text={error} />
        {status && (
          <dl className="facts">
            <dt>Address</dt>
            <dd>
              <code>{status.endpoint}</code>, reachable from this computer only
            </dd>
            <dt>Running since</dt>
            <dd>{formatFull(status.startedAt)}</dd>
            <dt>Database</dt>
            <dd>
              {formatBytes(status.database.bytes)}, {formatCount(status.database.events)} events,
              not encrypted
            </dd>
            <dt>Version</dt>
            <dd>{status.version}</dd>
          </dl>
        )}
        <div className="actions start">
          <button type="button" onClick={() => void window.missionglass.showDataFolder()}>
            Show data folder
          </button>
        </div>
      </Section>

      <Section title="Network">
        <p>
          Missionglass contacts nothing on the internet: no accounts, analytics, crash reports or
          update checks.{' '}
          {inEditor
            ? 'This tab has no network access. The extension passes its requests to the local server.'
            : 'The window is blocked from any address other than this computer.'}
        </p>
      </Section>

      <Section title="Recent administrative actions">
        {audit.length === 0 ? (
          <p className="hint">None yet.</p>
        ) : (
          <ul className="audit">
            {audit.slice(0, 20).map((entry) => (
              <li key={entry.id}>
                <time>{formatFull(entry.at)}</time> <code>{entry.action}</code> {entry.detail}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Delete everything">
        <p>Removes every project, mission, event, alert and note, and this list of actions.</p>
        <DangerButton
          label="Delete all data"
          title="Delete all Missionglass data?"
          explanation="This permanently deletes every project on this computer. It cannot be undone."
          action={() => api.request('DELETE', '/api/data')}
        />
      </Section>
    </>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="setting">
      <h2>{title}</h2>
      {note && <p className="hint">{note}</p>}
      {children}
    </section>
  );
}

/** Saves when you leave the field or press Enter. */
function SavedInput({
  label,
  hint,
  unit,
  number,
  value,
  onSave,
}: {
  label: string;
  hint?: string;
  unit?: string;
  number?: boolean;
  value: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value && (!number || draft.trim() !== '')) onSave(draft);
    setDraft(null);
  };
  return (
    <label className="field">
      {label}
      <span className="with-unit">
        <input
          type={number ? 'number' : 'text'}
          value={draft ?? value}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
        {unit}
      </span>
      {hint && <small>{hint}</small>}
    </label>
  );
}
