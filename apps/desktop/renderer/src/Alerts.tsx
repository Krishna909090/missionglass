import { useState } from 'react';
import type { Alert, AlertStatus } from '@missionglass/shared';
import { api } from './api';
import { useData } from './data';
import { formatFull, missionTitle, plural } from './format';
import { Ago, basisLabel, Empty, ErrorText, Segments, SeverityMark, useAction } from './ui';

export function Alerts() {
  const { alerts, project, go } = useData();
  const [status, setStatus] = useState<AlertStatus>('open');
  const shown = alerts.filter((a) => a.projectId === project?.id && a.status === status);
  return (
    <div className="page">
      <header>
        <h1>Alerts</h1>
        <p>
          Exact checks of recorded events. Missionglass never changes or stops an agent on its own.
        </p>
      </header>
      <div className="filters">
        <Segments
          label="Alert status"
          value={status}
          onChange={setStatus}
          options={[
            ['open', 'Open'],
            ['acknowledged', 'Acknowledged'],
            ['dismissed', 'Dismissed'],
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <Empty title={`No ${status} alerts`}>
          <p>
            Missionglass looks for repeated messages and tool calls, circular handoffs, failures,
            retries and silence. You can change the limits in Settings.
          </p>
        </Empty>
      ) : (
        <ul className="alerts">
          {shown.map((alert) => (
            <li key={alert.id}>
              <AlertCard alert={alert} />
              <button
                type="button"
                onClick={() =>
                  go({ page: 'mission', missionId: alert.missionId, alertId: alert.id })
                }
              >
                Show {plural(alert.evidence.length, 'evidence event')} in the mission
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AlertCard({ alert }: { alert: Alert }) {
  const { missions } = useData();
  const [note, setNote] = useState(alert.note);
  const { run, busy, error } = useAction();
  const mission = missions?.find((m) => m.id === alert.missionId);
  // The new state comes back over the live connection, which updates every view at once.
  const update = (changes: { status?: AlertStatus; note?: string }) =>
    void run(() => api.request('PATCH', `/api/alerts/${alert.id}`, changes));
  return (
    <article className="alert">
      <p className="meta">
        <SeverityMark severity={alert.severity} />
        <span>{basisLabel(alert)}</span>
        <span title={formatFull(alert.updatedAt)}>
          <Ago at={alert.updatedAt} />
        </span>
        {mission && <span>{missionTitle(mission)}</span>}
      </p>
      <h3>{alert.title}</h3>
      <p>{alert.explanation}</p>
      <p className="hint">Next step: {alert.suggestion}</p>
      <label className="field">
        Note
        <textarea
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onBlur={() => note !== alert.note && update({ note })}
        />
      </label>
      <ErrorText text={error} />
      <div className="actions start">
        {alert.status !== 'acknowledged' && (
          <button type="button" disabled={busy} onClick={() => update({ status: 'acknowledged' })}>
            Acknowledge
          </button>
        )}
        {alert.status !== 'dismissed' && (
          <button type="button" disabled={busy} onClick={() => update({ status: 'dismissed' })}>
            Dismiss
          </button>
        )}
        {alert.status !== 'open' && (
          <button type="button" disabled={busy} onClick={() => update({ status: 'open' })}>
            Reopen
          </button>
        )}
      </div>
    </article>
  );
}
