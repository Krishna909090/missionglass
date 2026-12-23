import { z } from 'zod';
import {
  AGENT_STATES,
  CLIENT_EVENT_TYPES,
  CONTENT_FIELDS,
  LIMITS,
  SCHEMA_VERSION,
  type MissionglassEvent,
} from './core';

export const idSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
    'must start with a letter or digit and use only letters, digits, ".", "_", ":" or "-"',
  )
  .max(LIMITS.idLength);

const short = z.string().min(1).max(LIMITS.shortText);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const encoder = new TextEncoder();
const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value) ?? '').length;

const toolPayload = z
  .json()
  .refine((value) => jsonBytes(value) <= LIMITS.toolPayloadBytes, 'is larger than 16 KiB');

const usageSchema = z
  .strictObject({
    inputTokens: count.optional(),
    outputTokens: count.optional(),
    costUsd: z.number().nonnegative().finite().optional(),
    costSource: short.optional(),
  })
  .refine((usage) => usage.costUsd === undefined || usage.costSource !== undefined, {
    message: 'costUsd needs costSource, so the price can be checked',
    path: ['costSource'],
  });

const payloadSchema = z.strictObject({
  missionName: short.optional(),
  goal: z.string().min(1).max(LIMITS.goalLength).optional(),
  agentName: short.optional(),
  role: short.optional(),
  responsibility: z.string().max(LIMITS.goalLength).optional(),
  message: z.string().max(LIMITS.messageLength).optional(),
  toolName: short.optional(),
  toolCallId: idSchema.optional(),
  toolInput: toolPayload.optional(),
  toolOutput: toolPayload.optional(),
  status: short.optional(),
  error: z
    .strictObject({
      code: short.optional(),
      message: z.string().max(LIMITS.errorLength).optional(),
    })
    .optional(),
  attempt: count.min(1).optional(),
  durationMs: z.number().nonnegative().finite().optional(),
  usage: usageSchema.optional(),
  fingerprint: z
    .string()
    .regex(/^[a-f0-9]{16,64}$/)
    .optional(),
  withheld: z.array(z.enum(CONTENT_FIELDS)).max(3).optional(),
  truncated: z.array(z.enum(CONTENT_FIELDS)).max(3).optional(),
  redactions: count.optional(),
});

const attributesSchema = z
  .record(
    z.string().min(1).max(LIMITS.attributeKeyLength),
    z.union([
      z.string().max(LIMITS.attributeValueLength),
      z.number().finite(),
      z.boolean(),
      z.null(),
    ]),
  )
  .refine((a) => Object.keys(a).length <= LIMITS.attributeCount, 'has more than 32 entries');

export const eventSchema = z
  .strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    eventId: idSchema,
    eventType: z.enum(CLIENT_EVENT_TYPES),
    occurredAt: z.iso.datetime({ message: 'must be a UTC ISO-8601 timestamp ending in Z' }),
    projectId: idSchema,
    missionId: idSchema,
    agentId: idSchema.optional(),
    receiverAgentId: idSchema.optional(),
    traceId: idSchema.optional(),
    spanId: idSchema.optional(),
    parentEventId: idSchema.optional(),
    correlationId: idSchema.optional(),
    provider: short.optional(),
    framework: short.optional(),
    model: short.optional(),
    payload: payloadSchema.optional(),
    attributes: attributesSchema.optional(),
  })
  .superRefine((event, ctx) => {
    const need = (ok: unknown, path: string[], message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path, message });
    };
    const type = event.eventType;
    if (type.startsWith('agent.')) need(event.agentId, ['agentId'], `is required for ${type}`);
    if (type.startsWith('agent.message.') || type === 'agent.handoff')
      need(event.receiverAgentId, ['receiverAgentId'], `is required for ${type}`);
    if (type.startsWith('agent.tool.'))
      need(event.payload?.toolName, ['payload', 'toolName'], `is required for ${type}`);
    if (type === 'mission.started')
      need(event.payload?.goal, ['payload', 'goal'], 'is required for mission.started');
    if (type === 'agent.status.changed')
      need(
        (AGENT_STATES as readonly string[]).includes(event.payload?.status ?? ''),
        ['payload', 'status'],
        `must be one of ${AGENT_STATES.join(', ')}`,
      );
    need(jsonBytes(event) <= LIMITS.eventBytes, [], 'event is larger than 128 KiB');
  });

export type ParseResult =
  { ok: true; event: MissionglassEvent } | { ok: false; eventId?: string; errors: string[] };

/** Validates one untrusted event. Errors name the field, never echo its value. */
export function parseEvent(input: unknown): ParseResult {
  const result = eventSchema.safeParse(input);
  if (result.success) return { ok: true, event: result.data as MissionglassEvent };
  const id = idSchema.safeParse((input as { eventId?: unknown } | null)?.eventId);
  return {
    ok: false,
    ...(id.success && { eventId: id.data }),
    errors: result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || 'event'}: ${issue.message}`),
  };
}
