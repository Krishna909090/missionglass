import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeTraces, MalformedError } from '../src/index';

const folder = new URL('./recordings/', import.meta.url);
const body = (file: string) => readFileSync(new URL(file, folder));
const PROTOBUF = 'application/x-protobuf';
const JSON_TYPE = 'application/json';

const request = (span: object, more: object = {}) =>
  Buffer.from(JSON.stringify({ resourceSpans: [{ ...more, scopeSpans: [{ spans: [span] }] }] }));
const minimal = {
  traceId: 'AB'.repeat(16),
  spanId: 'cd'.repeat(8),
  startTimeUnixNano: '1798104074514000000',
  endTimeUnixNano: '1798104074514500000',
};

describe('Protocol Buffers', () => {
  it('reads what the official Python library wrote', () => {
    const { spans, rejected } = decodeTraces(body('pydantic-ai.bin'), PROTOBUF);
    expect(rejected).toBe(0);
    expect(spans).toHaveLength(8);
    const root = spans.find((s) => s.parentId === null)!;
    expect(root).toMatchObject({
      name: 'invoke_agent travel_planner',
      scope: 'pydantic-ai',
      service: 'unknown_service:python',
      remoteParent: false,
      failed: false,
    });
    expect(root.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(root.attributes.get('gen_ai.aggregated_usage.input_tokens')).toBe(116);
    expect(new Date(root.start).toISOString()).toMatch(/^2026-12-24T09:/);
    expect(root.end - root.start).toBeCloseTo(19.5, 0);
  });

  it('reads every kind of value', () => {
    // attributes: { list: [true, -3, 0.5], map: { a: "ü" }, nothing: (empty) }
    const span = Buffer.concat([
      field(1, Buffer.alloc(16, 1)),
      field(2, Buffer.alloc(8, 2)),
      Buffer.from([0x39, 0, 0, 0, 0, 1, 0, 0, 0, 0x41, 0, 0, 0, 0, 1, 0, 0, 0]),
      attribute(
        'list',
        field(
          5,
          Buffer.concat([
            field(1, Buffer.from([0x10, 1])),
            field(1, Buffer.from([0x18, 0xfd, ...Array<number>(8).fill(0xff), 1])),
            field(1, Buffer.from([0x21, 0, 0, 0, 0, 0, 0, 0xe0, 0x3f])),
          ]),
        ),
      ),
      attribute('map', field(6, field(1, pair('a', field(1, Buffer.from('ü')))))),
      attribute('nothing', Buffer.alloc(0)),
    ]);
    const { spans } = decodeTraces(field(1, field(2, field(2, span))), PROTOBUF);
    expect(Object.fromEntries(spans[0]!.attributes)).toEqual({
      list: [true, -3, 0.5],
      map: { a: 'ü' },
      nothing: null,
    });
  });

  it('never crashes on a damaged body', () => {
    const whole = body('openai-agents-openinference.bin');
    let state = 7;
    const random = (below: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
      return (state >>> 8) % below;
    };
    let refused = 0;
    for (let round = 0; round < 400; round++) {
      const damaged = Buffer.from(whole.subarray(0, 1 + random(whole.length)));
      for (let i = 0; i < 5; i++) damaged[random(damaged.length)] = random(256);
      try {
        decodeTraces(damaged, PROTOBUF);
      } catch (error) {
        expect(error).toBeInstanceOf(MalformedError);
        refused++;
      }
    }
    expect(refused).toBeGreaterThan(300);
  });

  it('refuses values that are nested without end', () => {
    let value = field(1, Buffer.from('x'));
    for (let i = 0; i < 200; i++) value = field(5, field(1, value));
    const span = attribute('deep', value);
    expect(() => decodeTraces(field(1, field(2, field(2, span))), PROTOBUF)).toThrow(
      MalformedError,
    );
  });
});

describe('JSON', () => {
  it('reads what the official JavaScript library wrote', () => {
    const { spans, rejected } = decodeTraces(body('ai-sdk.json'), JSON_TYPE);
    expect(rejected).toBe(0);
    expect(spans).toHaveLength(12);
    expect(spans.filter((s) => s.parentId === null)).toHaveLength(1);
    expect(spans[0]!.attributes.get('gen_ai.usage.input_tokens')).toBe(20);
  });

  it('accepts a span with only what it needs', () => {
    const resource = { attributes: [{ key: 'service.name', value: { stringValue: 'shop' } }] };
    const { spans } = decodeTraces(request(minimal, { resource }), JSON_TYPE);
    expect(spans[0]).toMatchObject({ traceId: 'ab'.repeat(16), parentId: null, service: 'shop' });
    expect(spans[0]!.end - spans[0]!.start).toBeCloseTo(0.5, 2);
  });

  it.each([
    ['no trace id', { traceId: '' }],
    ['an empty trace id', { traceId: '0'.repeat(32) }],
    ['a trace id that is not hexadecimal', { traceId: 'z'.repeat(32) }],
    ['no start', { startTimeUnixNano: undefined }],
    ['an end before its start', { endTimeUnixNano: '1' }],
    ['a time that no date can hold', { endTimeUnixNano: '9e30' }],
  ])('leaves out a span with %s', (_what, change) => {
    const result = decodeTraces(request({ ...minimal, ...change }), JSON_TYPE);
    expect(result).toEqual({ spans: [], rejected: 1 });
  });

  it.each([
    ['server', { kind: 2 }, true],
    ['consumer', { kind: 5 }, true],
    ['one that says so', { flags: 0x301 }, true],
    ['one that says the opposite', { flags: 0x101 }, false],
    ['one that says nothing', {}, false],
  ])('knows whether the parent is in another program: %s', (_what, more, remote) => {
    const span = { ...minimal, parentSpanId: 'ef'.repeat(8), ...more };
    expect(decodeTraces(request(span), JSON_TYPE).spans[0]!.remoteParent).toBe(remote);
  });

  it.each(['', '{', '[]', 'null', '{"resourceSpans":1}'])('refuses %j', (text) => {
    expect(() => decodeTraces(Buffer.from(text), JSON_TYPE)).toThrow(MalformedError);
  });

  it('survives odd structures', () => {
    const odd = { ...minimal, attributes: [1, null, { key: 'a' }], events: 'x', status: [] };
    expect(decodeTraces(request(odd), JSON_TYPE).spans).toHaveLength(1);
  });
});

it('has recordings of both encodings', () => {
  const files = readdirSync(folder);
  expect(files.some((f) => f.endsWith('.bin')) && files.some((f) => f.endsWith('.json'))).toBe(
    true,
  );
});

/** One field with a length, as Protocol Buffers write it. */
function field(id: number, content: Buffer): Buffer {
  const length: number[] = [];
  for (let rest = content.length; ; rest >>>= 7) {
    length.push(rest > 127 ? (rest & 127) | 128 : rest);
    if (rest <= 127) break;
  }
  return Buffer.concat([Buffer.from([id * 8 + 2, ...length]), content]);
}
function pair(key: string, value: Buffer) {
  return Buffer.concat([field(1, Buffer.from(key)), field(2, value)]);
}
function attribute(key: string, value: Buffer) {
  return field(9, pair(key, value));
}
