/** Where Claude Code keeps settings that are only for this computer. */
export const SETTINGS_FILE = '.claude/settings.local.json';

/** The steps that Missionglass can show. Interrupt needs Claude Code 2.1.335. */
const STEPS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PostToolBatch',
  'PermissionRequest',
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
const hooks = ({ endpoint, key }: Connection) => {
  const command =
    `curl -s -m 2 --noproxy '*' -o /dev/null -H 'Content-Type: application/json' ` +
    `-H 'x-missionglass-key: ${key}' --data-binary @- ${endpoint}/v1/claude-code || true`;
  return [{ hooks: [{ type: 'command', command, timeout: 5 }] }];
};
const OURS = /x-missionglass-key: ([\w-]+)'.* (https?:\/\/[^\s/]+)\/v1\/claude-code/;

/** The file for someone who has no such settings yet. */
export function claudeCodeSettings(endpoint: string, key: string): string {
  const lines = STEPS.map((step) => `    "${step}": ${JSON.stringify(hooks({ endpoint, key }))}`);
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

export function withConnection(text: string, connection: Connection): string {
  if (!text.trim()) return claudeCodeSettings(connection.endpoint, connection.key) + '\n';
  const settings = parse(text);
  const all = others((settings.hooks as Json | undefined) ?? {});
  for (const step of STEPS) {
    const present = all[step];
    all[step] = [...(Array.isArray(present) ? present : []), ...hooks(connection)];
  }
  return print({ ...settings, hooks: all }, text);
}

export function withoutConnection(text: string): string {
  const { hooks: all, ...settings } = parse(text);
  const rest = others((all as Json | undefined) ?? {});
  return print({ ...settings, ...(Object.keys(rest).length && { hooks: rest }) }, text);
}
