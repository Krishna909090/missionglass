import { useId, useState, type ReactNode } from 'react';

/** A labelled input with its hint and the first thing that is wrong with it. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="field" data-invalid={error !== undefined}>
      {/* Hint and error stay outside the label, so the field is announced by its name alone. */}
      <label>
        {label}
        {children}
      </label>
      {error ? (
        <small className="error" role="alert">
          {error}
        </small>
      ) : (
        hint && <small>{hint}</small>
      )}
    </div>
  );
}

/** A list of short texts. Enter or a comma adds what was typed; a click on an item removes it. */
export function ListField({
  label,
  hint,
  error,
  values,
  placeholder,
  suggestions,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  values: string[];
  placeholder?: string;
  suggestions?: string[];
  onChange: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const id = useId();
  const add = () => {
    const text = draft.trim();
    if (text && !values.includes(text)) onChange([...values, text]);
    setDraft('');
  };
  return (
    <div className="field" data-invalid={error !== undefined}>
      <label htmlFor={id}>{label}</label>
      {values.length > 0 && (
        <ul className="chips">
          {values.map((value) => (
            <li key={value}>
              <button
                type="button"
                title="Remove"
                aria-label={`Remove ${value}`}
                onClick={() => onChange(values.filter((v) => v !== value))}
              >
                {value}
                <span aria-hidden>×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        value={draft}
        placeholder={placeholder}
        list={suggestions ? `${id}-list` : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ',') return;
          event.preventDefault();
          add();
        }}
      />
      {suggestions && (
        <datalist id={`${id}-list`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
      {error ? (
        <small className="error" role="alert">
          {error}
        </small>
      ) : (
        hint && <small>{hint}</small>
      )}
    </div>
  );
}

/** Says what is wrong with a field in plain words. */
export function plainProblem(message: string): string {
  if (message.startsWith('Too small')) return 'This is needed';
  if (message.startsWith('Too big')) return 'This is too long';
  if (message.startsWith('Invalid')) return 'This is not valid';
  return message.charAt(0).toUpperCase() + message.slice(1);
}
