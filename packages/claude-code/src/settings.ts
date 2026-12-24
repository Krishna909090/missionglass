/** Where Claude Code keeps settings that are only for this computer. */
export const SETTINGS_FILE = '.claude/settings.local.json';

/** Claude Code reports what it writes piece by piece, and waits each time before it shows the piece. */
const WRITES = 'MessageDisplay';

/** The steps that Missionglass can show. Interrupt needs Claude Code 2.1.335. */
const STEPS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PostToolBatch',
  'PermissionRequest',
  WRITES,
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'Interrupt',
  'SessionEnd',
];

/** Long commands and long thinking are normal here, and without inputs there is little to see. */
export const FITTING = {
  capture: { messageContent: true, toolInputs: true, toolOutputs: true },
  monitor: { stallSeconds: 900, missionTimeoutSeconds: 14_400 },
};

export interface Connection {
  endpoint: string;
  key: string;
}

/**
 * Sends each step to this computer. It prints nothing and never fails, so Claude Code works the same
 * when Missionglass is closed. Proxies are left out, because the steps must not leave the computer.
 */
const hooks = (step: string, { endpoint, key }: Connection) => {
  const send =
    `curl -s -m 2 --noproxy '*' -o /dev/null -H 'Content-Type: application/json' ` +
    `-H 'x-missionglass-key: ${key}' --data-binary @- ${endpoint}/v1/claude-code`;
  // In the background, a server that hangs cannot hold back what Claude Code shows. The pieces have
  // numbers, so they may arrive in any order.
  const command =
    step === WRITES
      ? `body=$(cat); (printf '%s' "$body" | ${send}) >/dev/null 2>&1 &`
      : `${send} || true`;
  return [{ hooks: [{ type: 'command', command, timeout: 5 }] }];
};
const OURS = /x-missionglass-key: ([\w-]+)'.* (https?:\/\/[^\s/]+)\/v1\/claude-code/;

/** The file for someone who has no such settings yet. */
export function claudeCodeSettings(endpoint: string, key: string): string {
  const lines = STEPS.map(
    (step) => `    "${step}": ${JSON.stringify(hooks(step, { endpoint, key }))}`,
  );
  return `{\n  "hooks": {\n${lines.join(',\n')}\n  }\n}`;
}

// --- In a file that has other settings too ---------------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const commandOf = (hook: unknown) =>
  isObject(hook) && typeof hook.command === 'string' ? hook.command : '';

export class SettingsProblem extends Error {}

function parse(text: string): Json {
  let settings: unknown;
  try {
    settings = JSON.parse(text.replace(/^\uFEFF/, '').trim() || '{}');
  } catch {
    // Reported below. The message of the parser could repeat what is in the file.
  }
  if (!isObject(settings) || (settings.hooks !== undefined && !isObject(settings.hooks)))
    throw new SettingsProblem(`${SETTINGS_FILE} is not valid. Correct it first, then try again.`);
  return settings;
}

/** Writes the settings the way the file was written. */
function print(settings: Json, before: string): string {
  const indent = /^\s*\{\r?\n([ \t]+)/.exec(before)?.[1] ?? '  ';
  const text = JSON.stringify(settings, null, indent) + '\n';
  return before.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text;
}

/** Takes out what Missionglass added, and nothing else. */
function others(all: Json): Json {
  return Object.fromEntries(
    Object.entries(all).flatMap(([step, groups]) => {
      if (!Array.isArray(groups)) return [[step, groups]];
      const kept = groups.flatMap((group: unknown) => {
        if (!isObject(group) || !Array.isArray(group.hooks)) return [group];
        const rest = group.hooks.filter((hook) => !OURS.test(commandOf(hook)));
        if (rest.length === group.hooks.length) return [group];
        return rest.length ? [{ ...group, hooks: rest }] : [];
      });
      return kept.length || !groups.length ? [[step, kept]] : [];
    }),
  );
}

/** What the file is connected to, or null. A file that is not valid is connected to nothing. */
export function readConnection(text: string): Connection | null {
  const [, key, endpoint] = OURS.exec(text) ?? [];
  return key && endpoint ? { key, endpoint } : null;
}

/** Whether the file has every command of this version. An earlier one may have added fewer. */
export function isComplete(text: string): boolean {
  const connection = readConnection(text);
  if (!connection) return false;
  const all = (parse(text).hooks as Json | undefined) ?? {};
  return STEPS.every((step) => {
    const [{ hooks: [mine] = [] } = {}] = hooks(step, connection);
    const groups = all[step];
    return (
      Array.isArray(groups) &&
      groups.some(
        (group) =>
          isObject(group) &&
          Array.isArray(group.hooks) &&
          group.hooks.some((hook) => commandOf(hook) === mine?.command),
      )
    );
  });
}

export function withConnection(text: string, connection: Connection): string {
  if (!text.trim()) return claudeCodeSettings(connection.endpoint, connection.key) + '\n';
  const settings = parse(text);
  const all = others((settings.hooks as Json | undefined) ?? {});
  for (const step of STEPS) {
    const present = all[step];
    all[step] = [...(Array.isArray(present) ? present : []), ...hooks(step, connection)];
  }
  return print({ ...settings, hooks: all }, text);
}

export function withoutConnection(text: string): string {
  const { hooks: all, ...settings } = parse(text);
  const rest = others((all as Json | undefined) ?? {});
  return print({ ...settings, ...(Object.keys(rest).length && { hooks: rest }) }, text);
}
