import { createHmac } from 'node:crypto';
import {
  CONTENT_FIELDS,
  normaliseForFingerprint,
  redactValue,
  type MissionglassEvent,
  type Attributes,
  type ContentField,
  type EventPayload,
} from '@missionglass/event-protocol';
import type { CapturePolicy } from '@missionglass/shared';

/**
 * Turns a valid event into what may be written to disk: content the project does not capture is
 * dropped, attributes are filtered and secrets are replaced. Runs before anything is stored,
 * broadcast or evaluated.
 */
export function applyPolicy(
  event: MissionglassEvent,
  policy: CapturePolicy,
  salt: Buffer,
): MissionglassEvent {
  const result: MissionglassEvent = { ...event };
  const redaction = {
    secrets: policy.redactSecrets,
    emails: policy.redactEmails,
    phones: policy.redactPhones,
    cards: policy.redactCards,
  };
  let redactions = 0;

  if (event.payload) {
    const payload: EventPayload = { ...event.payload };
    const source = payload.message ?? payload.toolInput;
    if (!payload.fingerprint && source !== undefined)
      payload.fingerprint = createHmac('sha256', salt)
        .update(normaliseForFingerprint(source))
        .digest('hex')
        .slice(0, 32);

    const allowed: Record<ContentField, boolean> = {
      message: policy.messageContent,
      toolInput: policy.toolInputs,
      toolOutput: policy.toolOutputs,
    };
    const withheld = new Set(payload.withheld);
    for (const field of CONTENT_FIELDS) {
      if (payload[field] === undefined || allowed[field]) continue;
      delete payload[field];
      withheld.add(field);
    }
    if (withheld.size > 0) payload.withheld = [...withheld];

    // Machine-made fields are left alone: a hash could look like a card number.
    const { fingerprint, toolCallId, withheld: kept, truncated, ...text } = payload;
    const clean = redactValue(text, redaction);
    redactions += clean.count;
    result.payload = {
      ...(clean.value as EventPayload),
      ...(fingerprint && { fingerprint }),
      ...(toolCallId && { toolCallId }),
      ...(kept && { withheld: kept }),
      ...(truncated && { truncated }),
    };
  }

  if (event.attributes) {
    const allowlist = policy.attributeAllowlist;
    const attributes = allowlist
      ? Object.fromEntries(Object.entries(event.attributes).filter(([k]) => allowlist.includes(k)))
      : event.attributes;
    const clean = redactValue(attributes, redaction);
    redactions += clean.count;
    result.attributes = clean.value as Attributes;
  }

  const total = redactions + (event.payload?.redactions ?? 0);
  if (total > 0) result.payload = { ...result.payload, redactions: total };
  return result;
}
