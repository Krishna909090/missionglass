import { LIMITS, type ContentField, type EventPayload } from '@missionglass/event-protocol';

/** What Claude Code sends at a step: https://code.claude.com/docs/en/hooks */
export interface Hook {
  name: string;
  session: string;
  /** The same for everything that follows from one message. */
  prompt: string;
  folder: string;
  /** The helper this happened in, or null for Claude Code itself. */
  helper: { id: string; type: string } | null;
  model: string | undefined;
  tool: string;
  callId: string;
  all: Record<string, unknown>;
}

export function readHook(body: unknown): Hook | null {
  if (!isObject(body)) return null;
  const name = text(body.hook_event_name);
  const session = text(body.session_id);
  if (!name || !session) return null;
  const helper = text(body.agent_id);
  const type = text(body.agent_type);
  // In a terminal, Claude Code writes a proposal for the next message after each answer. It reports
  // that as a helper without a type, but nobody asked for it.
  if (helper && !type) return null;
  return {
    name,
    session,
    prompt: text(body.prompt_id) || session,
    folder: text(body.cwd),
    helper: helper ? { id: helper, type } : null,
    model: text(body.model) || undefined,
    tool: text(body.tool_name),
    callId: text(body.tool_use_id),
    all: body,
  };
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** An editor adds what is open or selected to a message. The person did not write that. */
export const written = (prompt: string) =>
  prompt.replace(/<(ide_\w+|system-reminder)>[\s\S]*?<\/\1>/g, '').trim();

/** When a helper in the background is done, Claude Code tells itself in the form of a message. */
export function endedInBackground(prompt: string): string | null {
  const from = /^\s*<agent-message from="([^"]*)"/.exec(prompt);
  if (from) return from[1]!;
  // Up to version 2.1.356, and for commands in the background.
  if (!/^\s*<task-notification>/.test(prompt)) return null;
  return /<task-id>([^<]*)<\/task-id>/.exec(prompt)?.[1]?.trim() ?? '';
}

/** The ids of the helpers that go on after Claude Code has answered. Servers and the like are left out. */
export const helpersStillRunning = (tasks: unknown): string[] =>
  (Array.isArray(tasks) ? tasks : [])
    .filter(isObject)
    .filter((task) => task.type === 'subagent' && task.status === 'running')
    .map((task) => text(task.id));

// --- What a tool got and gave --------------------------------------------------------------------

const PATHS = new Set(['file_path', 'notebook_path', 'path']);
const LONG = 2_000;

/** The input of a tool, with file names as they are seen from the folder of the session. */
export function toolInput(hook: Hook): unknown {
  const input = hook.all.tool_input;
  if (!isObject(input)) return input;
  const inside = `${hook.folder}/`;
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [
      key,
      PATHS.has(key) && hook.folder && text(value).startsWith(inside)
        ? text(value).slice(inside.length)
        : value,
    ]),
  );
}

/** What a person would want to read of the result: what was printed, or which lines have changed. */
export function toolOutput(result: unknown): unknown {
  if (!isObject(result)) return textOfParts(result) ?? result;
  if (typeof result.stdout === 'string')
    return [result.stdout, text(result.stderr)].filter(Boolean).join('\n');
  if (Array.isArray(result.structuredPatch) && result.structuredPatch.length > 0)
    return result.structuredPatch
      .filter(isObject)
      .map((part) => (Array.isArray(part.lines) ? part.lines.join('\n') : ''))
      .join('\n…\n');
  if (isObject(result.file)) {
    const { content, base64 } = result.file;
    if (base64 !== undefined) return '[a file that is not text]';
    if (typeof content === 'string') return content;
  }
  const rest = Object.entries(result).filter(([key]) => key !== 'originalFile');
  return textOfParts(result.content) ?? Object.fromEntries(rest);
}

/** The text of a list of parts, as in [{"type":"text","text":"Sunny"}]. */
function textOfParts(parts: unknown): string | undefined {
  if (!Array.isArray(parts) || !parts.every((part) => isObject(part) && 'type' in part)) return;
  return parts
    .map((part) => (part.type === 'text' ? text(part.text) : `[${part.type}]`))
    .join('\n');
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? '');

/** Long texts inside are cut one by one, so that the name of a file stays when its content is large. */
export function fitted(field: ContentField, value: unknown): EventPayload {
  if (value === undefined || value === null) return {};
  if (bytes(value) <= LIMITS.toolPayloadBytes) return { [field]: value };
  const cut = (part: unknown): unknown => {
    if (typeof part === 'string' && part.length > LONG)
      return `${part.slice(0, LONG)}… [${part.length} characters in all]`;
    if (Array.isArray(part)) return part.map(cut);
    if (isObject(part))
      return Object.fromEntries(Object.entries(part).map(([key, inner]) => [key, cut(inner)]));
    return part;
  };
  const shorter = cut(value);
  return {
    [field]: bytes(shorter) <= LIMITS.toolPayloadBytes ? shorter : '[TRUNCATED:size]',
    truncated: [field],
  };
}
