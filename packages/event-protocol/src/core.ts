/**
 * Dependency-free part of the protocol: types, limits and redaction.
 * The SDK bundles this file, so it must not import anything.
 */
export const SCHEMA_VERSION = '1.0' as const;

/** Types a client may send. */
export const CLIENT_EVENT_TYPES = [
  'mission.started',
  'mission.completed',
  'mission.failed',
  'agent.registered',
  'agent.started',
  'agent.status.changed',
  'agent.message.sent',
  'agent.message.received',
  'agent.handoff',
  'agent.tool.called',
  'agent.tool.completed',
  'agent.completed',
  'agent.failed',
  'agent.paused',
  'agent.resumed',
] as const;
export type AgentEventType = (typeof CLIENT_EVENT_TYPES)[number];

/** Reserved for Missionglass itself. Ingestion rejects it so a client cannot forge alerts. */
export const RESERVED_EVENT_TYPES = ['monitor.alert.created'] as const;

export const AGENT_STATES = [
  'starting',
  'working',
  /** Waiting for its model to answer. It says nothing about what the model reasons. */
  'thinking',
  'communicating',
  'waiting',
  'idle',
  'completed',
  'failed',
  'paused',
  'unknown',
] as const;
export type AgentState = (typeof AGENT_STATES)[number];

/**
 * The agent id that stands for the person or program that asked. It takes part in the conversation,
 * but it is not an agent: it is not counted, listed or given a stage.
 */
export const USER_ID = 'user';

/** The error code of a call to a tool that the agent does not have. */
export const UNKNOWN_TOOL = 'unknown_tool';
/** The code of the error when a person stopped the work, on a tool, an agent or a mission. */
export const INTERRUPTED = 'interrupted';

/** Payload fields that hold user content and are only kept when capture is switched on. */
export const CONTENT_FIELDS = ['message', 'toolInput', 'toolOutput'] as const;
export type ContentField = (typeof CONTENT_FIELDS)[number];

export const LIMITS = {
  idLength: 128,
  shortText: 256,
  goalLength: 4_000,
  messageLength: 16_000,
  errorLength: 2_000,
  toolPayloadBytes: 16_384,
  eventBytes: 131_072,
  attributeCount: 32,
  attributeKeyLength: 64,
  attributeValueLength: 512,
  batchSize: 100,
  requestBytes: 2_097_152,
} as const;

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  /** Only valid together with costSource: Missionglass never invents a price. */
  costUsd?: number;
  /** Where the price came from, e.g. "provider invoice" or "price list 2026-12-01". */
  costSource?: string;
}

export interface EventPayload {
  missionName?: string;
  goal?: string;
  agentName?: string;
  role?: string;
  responsibility?: string;
  message?: string;
  toolName?: string;
  toolCallId?: string;
  toolInput?: unknown;
  toolOutput?: unknown;
  status?: string;
  error?: { code?: string; message?: string };
  /** 1 for the first try, 2 for the first retry, and so on. */
  attempt?: number;
  durationMs?: number;
  usage?: Usage;
  /** Keyed hash of the content. Lets rules spot repeats without storing the content. */
  fingerprint?: string;
  /** Content fields that existed but were deliberately not captured. */
  withheld?: ContentField[];
  /** Content fields cut to fit the size limits. */
  truncated?: ContentField[];
  /** Number of values replaced by redaction. */
  redactions?: number;
}

export type Attributes = Record<string, string | number | boolean | null>;

export interface MissionglassEvent {
  schemaVersion: typeof SCHEMA_VERSION;
  eventId: string;
  eventType: AgentEventType;
  /** UTC ISO-8601, from the sender's clock. */
  occurredAt: string;
  projectId: string;
  missionId: string;
  agentId?: string;
  receiverAgentId?: string;
  traceId?: string;
  spanId?: string;
  parentEventId?: string;
  correlationId?: string;
  provider?: string;
  framework?: string;
  model?: string;
  payload?: EventPayload;
  attributes?: Attributes;
}

/** An event after ingestion. `seq` is the local arrival order. */
export interface StoredEvent extends MissionglassEvent {
  receivedAt: string;
  seq: number;
}

export interface RedactionOptions {
  secrets: boolean;
  emails: boolean;
  phones: boolean;
  cards: boolean;
}

const SECRET_PATTERNS: [string, RegExp][] = [
  [
    'private-key',
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  ],
  // packages/sdk-python has a copy of these patterns. Both are tested against the same cases.
  // Keys started with "ark_" before the app was called Missionglass.
  ['missionglass-key', /\b(?:mgk|ark)_[A-Za-z0-9_-]{20,}/g],
  ['api-key', /\bsk-[A-Za-z0-9_-]{16,}/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g],
  ['aws-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['google-key', /\bAIza[A-Za-z0-9_-]{30,}/g],
  ['slack-token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
];
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{12,}=*/gi;
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s/:@]{1,256}:[^\s/@]{1,256}@/gi;
const ASSIGNMENT =
  /\b((?:[A-Za-z0-9]{1,40}[_-]){0,4}(?:password|passwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|access[_-]?token|token))(["']?\s*[:=]\s*["']?)([^\s"',;}\]]{6,})/gi;
const SENSITIVE_KEY =
  /^(?:.*[_-])?(?:password|passwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|set-cookie|token|credentials?)$/i;
const SENSITIVE_CAMEL_KEY = /(?:Password|Secret|ApiKey|AccessKey|PrivateKey|Token|Credentials?)$/;

const EMAIL = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}\b/g;
const PHONE = /(?<![\w.-])\+?\d{1,3}?[ .-]?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?![\w-])/g;
const CARD = /(?<![\w-])\d(?:[ -]?\d){12,18}(?![\w-])/g;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

export function redactText(
  input: string,
  options: RedactionOptions,
): { value: string; count: number } {
  let count = 0;
  let value = input;
  const swap = (pattern: RegExp, label: string) => {
    value = value.replace(pattern, () => {
      count++;
      return `[REDACTED:${label}]`;
    });
  };
  if (options.secrets) {
    for (const [label, pattern] of SECRET_PATTERNS) swap(pattern, label);
    value = value.replace(BEARER, (_m, scheme: string) => {
      count++;
      return `${scheme} [REDACTED:credential]`;
    });
    value = value.replace(URL_CREDENTIALS, (_m, scheme: string) => {
      count++;
      return `${scheme}[REDACTED:credential]@`;
    });
    value = value.replace(ASSIGNMENT, (match, key: string, separator: string, secret: string) => {
      if (secret.startsWith('[REDACTED')) return match;
      count++;
      return `${key}${separator}[REDACTED:credential]`;
    });
  }
  if (options.cards) {
    value = value.replace(CARD, (match) => {
      if (!passesLuhn(match.replace(/\D/g, ''))) return match;
      count++;
      return '[REDACTED:card]';
    });
  }
  if (options.emails) swap(EMAIL, 'email');
  if (options.phones) swap(PHONE, 'phone');
  return { value, count };
}

/** Redacts every string inside a JSON-like value, and whole values under sensitive keys. */
export function redactValue(
  input: unknown,
  options: RedactionOptions,
  depth = 0,
): { value: unknown; count: number } {
  if (typeof input === 'string') return redactText(input, options);
  if (input === null || typeof input !== 'object') return { value: input, count: 0 };
  if (depth >= 12) return { value: '[TRUNCATED:depth]', count: 0 };
  let count = 0;
  const visit = (item: unknown) => {
    const result = redactValue(item, options, depth + 1);
    count += result.count;
    return result.value;
  };
  if (Array.isArray(input)) return { value: input.map(visit), count };
  const output: [string, unknown][] = [];
  for (const [key, item] of Object.entries(input)) {
    const sensitive = SENSITIVE_KEY.test(key) || SENSITIVE_CAMEL_KEY.test(key);
    if (options.secrets && sensitive && typeof item === 'string' && item !== '') {
      count++;
      output.push([key, '[REDACTED:credential]']);
    } else {
      output.push([key, visit(item)]);
    }
  }
  return { value: Object.fromEntries(output), count };
}

/** Canonical text used for fingerprints: case, spacing and object key order do not matter. */
export function normaliseForFingerprint(value: unknown): string {
  const text = typeof value === 'string' ? value : stableStringify(value);
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
