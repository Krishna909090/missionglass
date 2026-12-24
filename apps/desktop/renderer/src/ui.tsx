import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AgentState } from '@missionglass/event-protocol/core';
import type { MissionStatus } from '@missionglass/mission-model';
import type { Alert, Severity } from '@missionglass/shared';
import { formatAgo, formatFull } from './format';
import { useNow } from './data';

export const STATE_LABELS: Record<AgentState, string> = {
  starting: 'Starting',
  working: 'Working',
  thinking: 'Thinking',
  communicating: 'Communicating',
  waiting: 'Waiting',
  idle: 'Idle',
  completed: 'Completed',
  failed: 'Failed',
  paused: 'Paused',
  unknown: 'Unknown',
};

export function StateBadge({ state }: { state: AgentState | MissionStatus }) {
  const label = { ...STATE_LABELS, running: 'Running', stopped: 'Stopped' }[state];
  return (
    <span className="badge" data-state={state}>
      <i aria-hidden />
      {label}
    </span>
  );
}

const SEVERITY: Record<Severity, [symbol: string, label: string]> = {
  info: ['i', 'Info'],
  warning: ['!', 'Warning'],
  critical: ['×', 'Critical'],
};
export function SeverityMark({ severity }: { severity: Severity }) {
  const [symbol, label] = SEVERITY[severity];
  return (
    <span className="severity" data-severity={severity}>
      <b aria-hidden>{symbol}</b>
      {label}
    </span>
  );
}

export const basisLabel = (alert: Alert) =>
  alert.basis === 'simulated' ? 'Simulated example' : 'Rule check';

export function Ago({ at }: { at: string }) {
  const now = useNow(5000);
  return (
    <time dateTime={at} title={formatFull(at)}>
      {formatAgo(at, now)}
    </time>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="small"
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function Code({ text, label }: { text: string; label: string }) {
  return (
    <figure className="code">
      <figcaption>
        {label}
        <CopyButton text={text} />
      </figcaption>
      <pre>{text}</pre>
    </figure>
  );
}

export function Dialog({
  title,
  onClose,
  wide = false,
  children,
}: {
  title: string;
  onClose: () => void;
  /** For forms that need two columns. */
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      data-wide={wide}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

/** A button that explains the consequence and asks once before doing something permanent. */
export function DangerButton({
  label,
  title,
  explanation,
  action,
}: {
  label: string;
  title: string;
  explanation: string;
  action: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const { run, busy, error } = useAction();
  return (
    <>
      <button type="button" className="danger" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <p>{explanation}</p>
          <ErrorText text={error} />
          <div className="actions">
            <button type="button" autoFocus onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger solid"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await action();
                  setOpen(false);
                })
              }
            >
              {label}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function ErrorText({ text }: { text: string | null }) {
  return text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null;
}

/** Runs something that can fail, and keeps track of whether it is busy and what went wrong. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error };
}

export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}
