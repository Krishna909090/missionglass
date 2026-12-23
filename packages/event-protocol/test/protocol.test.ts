import { describe, expect, it } from 'vitest';
import { LIMITS, normaliseForFingerprint, parseEvent, redactText, redactValue } from '../src/index';
import redactionCases from './redaction-cases.json' with { type: 'json' };

const base = {
  schemaVersion: '1.0',
  eventId: 'e1',
  eventType: 'agent.message.sent',
  occurredAt: '2026-01-01T00:00:00.000Z',
  projectId: 'p',
  missionId: 'm',
  agentId: 'a',
  receiverAgentId: 'b',
  payload: { message: 'hello' },
};
const errorsOf = (change: object) => {
  const result = parseEvent({ ...base, ...change });
  return result.ok ? [] : result.errors;
};
const ALL = { secrets: true, emails: true, phones: true, cards: true };

describe('parseEvent', () => {
  it('accepts a valid event', () => expect(parseEvent(base).ok).toBe(true));

  it.each([
    ['another schema version', { schemaVersion: '2.0' }],
    ['an unknown field', { extra: 1 }],
    ['an unknown payload field', { payload: { chainOfThought: 'x' } }],
    ['a local timestamp', { occurredAt: '2026-01-01T00:00:00' }],
    ['a timestamp with an offset', { occurredAt: '2026-01-01T00:00:00+02:00' }],
    ['an id with a slash', { missionId: 'a/b' }],
    ['a forged alert', { eventType: 'monitor.alert.created' }],
    ['a message without receiver', { receiverAgentId: undefined }],
    ['a tool call without tool name', { eventType: 'agent.tool.called' }],
    ['a mission without goal', { eventType: 'mission.started' }],
    ['a made-up status', { eventType: 'agent.status.changed', payload: { status: 'dreaming' } }],
    ['a cost without its source', { payload: { usage: { costUsd: 1 } } }],
    ['an oversized message', { payload: { message: 'x'.repeat(LIMITS.messageLength + 1) } }],
    ['an oversized tool input', { payload: { toolInput: 'x'.repeat(LIMITS.toolPayloadBytes) } }],
    [
      'too many attributes',
      { attributes: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, i])) },
    ],
  ])('rejects %s', (_name, change) => expect(errorsOf(change)).not.toEqual([]));

  it('does not repeat rejected values in errors', () => {
    const errors = errorsOf({ missionId: 'my secret/value', payload: { status: 5 } });
    expect(errors.join()).toContain('missionId');
    expect(errors.join()).not.toContain('my secret');
  });

  it('survives input that is not an object', () => {
    for (const input of [null, undefined, 'x', 4, []]) expect(parseEvent(input).ok).toBe(false);
  });
});

describe('redaction', () => {
  // The Python SDK is tested against the same cases.
  it.each(redactionCases)('replaces $name', ({ input, output, count }) => {
    const secretsOnly = { secrets: true, emails: false, phones: false, cards: false };
    expect(redactValue(input, secretsOnly)).toEqual({ value: output, count });
  });

  it.each([
    'sk-ant-api03-abcdefghijklmnop1234',
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'AKIAIOSFODNN7EXAMPLE',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmN',
    'password=hunter2hunter2',
    'DB_PASSWORD: "correcthorse"',
    'Authorization: Bearer abcdef1234567890',
    'postgres://admin:s3cretpw@db.local/x',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----',
  ])('removes %s', (text) => {
    const { value, count } = redactText(`before ${text} after`, ALL);
    expect(count).toBeGreaterThan(0);
    expect(value).toContain('[REDACTED');
    for (const leak of [
      'hunter2',
      'correcthorse',
      's3cretpw',
      'MIIE',
      'abcdef1234567890',
      'IOSFODNN',
    ])
      expect(value).not.toContain(leak);
  });

  it('leaves ordinary text alone', () => {
    const text = 'Used 1204 tokens: the token budget is fine. Ask sk-8 about order 1234567890123.';
    expect(redactText(text, ALL)).toEqual({ value: text, count: 0 });
  });

  it('redacts personal data only when asked', () => {
    const text = 'Mail jo@example.com or call +1 415-555-0132, card 4242 4242 4242 4242';
    expect(redactText(text, { ...ALL, emails: false, phones: false, cards: false }).count).toBe(0);
    expect(redactText(text, ALL).value).toBe(
      'Mail [REDACTED:email] or call [REDACTED:phone], card [REDACTED:card]',
    );
  });

  it('redacts by key inside nested values and keeps numbers', () => {
    const { value, count } = redactValue(
      {
        headers: { authorization: 'abc', 'x-id': '1' },
        dbPassword: 'x',
        inputTokens: 5,
        list: ['sk-abcdefghijklmnopqrst'],
      },
      ALL,
    );
    expect(count).toBe(3);
    expect(value).toEqual({
      headers: { authorization: '[REDACTED:credential]', 'x-id': '1' },
      dbPassword: '[REDACTED:credential]',
      inputTokens: 5,
      list: ['[REDACTED:api-key]'],
    });
  });

  it('stays fast on hostile input', () => {
    const started = performance.now();
    for (const seed of ['a', 'a.', 'a@', '1 ', 'token_', 'http://', '-----BEGIN PRIVATE KEY-----'])
      redactText(seed.repeat(Math.ceil(LIMITS.messageLength / seed.length)), ALL);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

it('fingerprints ignore case, spacing and key order', () => {
  expect(normaliseForFingerprint(' Fix  THIS ')).toBe(normaliseForFingerprint('fix this'));
  expect(normaliseForFingerprint({ a: 1, b: [2] })).toBe(normaliseForFingerprint({ b: [2], a: 1 }));
});
