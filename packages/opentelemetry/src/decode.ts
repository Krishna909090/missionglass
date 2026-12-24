/**
 * Reads the body of an OTLP trace export, in both encodings that OTLP over HTTP allows.
 * https://opentelemetry.io/docs/specs/otlp/
 */

export type Value = string | number | boolean | null | Value[] | { [key: string]: Value };
export type Attributes = ReadonlyMap<string, Value>;

export interface Span {
  traceId: string;
  spanId: string;
  parentId: string | null;
  /** The parent belongs to another program, which may never send it. */
  remoteParent: boolean;
  name: string;
  /** The library that recorded the span. */
  scope: string;
  service: string | null;
  /** Milliseconds since 1970, with fractions. */
  start: number;
  end: number;
  attributes: Attributes;
  events: { name: string; attributes: Attributes }[];
  failed: boolean;
  statusMessage: string;
}

export interface Decoded {
  spans: Span[];
  /** Spans without a usable id or time. */
  rejected: number;
}

/** The message never repeats anything from the body. */
export class MalformedError extends Error {
  constructor() {
    super('The body is not a valid OTLP trace export');
  }
}

const MAX_DEPTH = 32;
const SERVER = 2;
const CONSUMER = 5;
const STATUS_ERROR = 2;
/** Bits of `flags`: "it is known whether the parent is remote" and "it is". */
const REMOTE = 0x300;

export function decodeTraces(body: Buffer, contentType: string): Decoded {
  try {
    return contentType.includes('json') ? fromJson(body) : fromProtobuf(body);
  } catch (error) {
    if (error instanceof RangeError || error instanceof SyntaxError) throw new MalformedError();
    throw error;
  }
}

interface RawSpan extends Omit<Span, 'parentId' | 'remoteParent' | 'scope' | 'service'> {
  parentId: string;
  kind: number;
  flags: number;
}

const emptySpan = (): RawSpan => ({
  traceId: '',
  spanId: '',
  parentId: '',
  name: '',
  kind: 0,
  flags: 0,
  start: 0,
  end: 0,
  attributes: new Map(),
  events: [],
  failed: false,
  statusMessage: '',
});

class Collector {
  readonly result: Decoded = { spans: [], rejected: 0 };

  add({ kind, flags, ...span }: RawSpan, scope: string, resource: Attributes) {
    const usable =
      isId(span.traceId, 32) &&
      isId(span.spanId, 16) &&
      span.start > 0 &&
      span.end >= span.start &&
      // The last moment a JavaScript date can hold.
      span.end <= 8.64e15;
    if (!usable) {
      this.result.rejected++;
      return;
    }
    const service = resource.get('service.name');
    this.result.spans.push({
      ...span,
      parentId: isId(span.parentId, 16) ? span.parentId : null,
      remoteParent: (flags & REMOTE) === REMOTE || kind === SERVER || kind === CONSUMER,
      scope,
      service: typeof service === 'string' ? service : null,
    });
  }
}

const isId = (id: string, length: number) =>
  id.length === length && /^[0-9a-f]+$/.test(id) && !/^0+$/.test(id);

// --- Protocol Buffers ----------------------------------------------------------------------------

interface Field {
  id: number;
  /** The content, or the raw bytes of a number. */
  bytes: Buffer;
  /** For small whole numbers. */
  number: number;
}

/** Walks over the fields of one message. Unknown fields come along and are ignored by the caller. */
function* fields(message: Buffer): Generator<Field> {
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let i = 0; i < 10; i++) {
      const byte = message[at++];
      if (byte === undefined) break;
      value += (byte & 0x7f) * 2 ** (7 * i);
      if (byte < 0x80) return value;
    }
    throw new MalformedError();
  };
  while (at < message.length) {
    const tag = varint();
    const id = Math.floor(tag / 8);
    const wire = tag % 8;
    let start = at;
    let number = 0;
    if (wire === 0) number = varint();
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      const length = varint();
      start = at;
      at += length;
    } else throw new MalformedError();
    if (id === 0 || at > message.length) throw new MalformedError();
    yield { id, bytes: message.subarray(start, at), number };
  }
}

const nanoseconds = (bytes: Buffer) => {
  if (bytes.length !== 8) throw new MalformedError();
  return Number(bytes.readBigUInt64LE()) / 1e6;
};

/** Negative numbers fill all 64 bits, which is more than a double can hold on the way. */
function int64(bytes: Buffer): number {
  let value = 0n;
  bytes.forEach((byte, i) => (value |= BigInt(byte & 0x7f) << BigInt(7 * i)));
  return Number(BigInt.asIntN(64, value));
}

function anyValue(message: Buffer, depth = 0): Value {
  if (depth > MAX_DEPTH) throw new MalformedError();
  let value: Value = null;
  for (const { id, bytes, number } of fields(message)) {
    if (id === 1) value = bytes.toString('utf8');
    else if (id === 2) value = number !== 0;
    else if (id === 3) value = int64(bytes);
    else if (id === 4) value = bytes.readDoubleLE();
    else if (id === 5) {
      const items: Value[] = [];
      for (const item of fields(bytes))
        if (item.id === 1) items.push(anyValue(item.bytes, depth + 1));
      value = items;
    } else if (id === 6) {
      const entries: [string, Value][] = [];
      for (const item of fields(bytes))
        if (item.id === 1) entries.push(keyValue(item.bytes, depth + 1));
      value = Object.fromEntries(entries);
    }
  }
  return value;
}

function keyValue(message: Buffer, depth = 0): [string, Value] {
  let key = '';
  let value: Value = null;
  for (const { id, bytes } of fields(message)) {
    if (id === 1) key = bytes.toString('utf8');
    else if (id === 2) value = anyValue(bytes, depth);
  }
  return [key, value];
}

function fromProtobuf(body: Buffer): Decoded {
  const collector = new Collector();
  for (const resourceSpans of fields(body)) {
    if (resourceSpans.id !== 1) continue;
    const resource = new Map<string, Value>();
    const groups: Buffer[] = [];
    for (const { id, bytes } of fields(resourceSpans.bytes)) {
      if (id === 1) {
        for (const field of fields(bytes))
          if (field.id === 1) resource.set(...keyValue(field.bytes));
      } else if (id === 2) groups.push(bytes);
    }
    for (const group of groups) {
      let scope = '';
      const spans: RawSpan[] = [];
      for (const { id, bytes } of fields(group)) {
        if (id === 1) {
          for (const field of fields(bytes)) if (field.id === 1) scope = field.bytes.toString();
        } else if (id === 2) spans.push(protobufSpan(bytes));
      }
      for (const span of spans) collector.add(span, scope, resource);
    }
  }
  return collector.result;
}

function protobufSpan(message: Buffer): RawSpan {
  const span = emptySpan();
  const attributes = new Map<string, Value>();
  span.attributes = attributes;
  for (const { id, bytes, number } of fields(message)) {
    if (id === 1) span.traceId = bytes.toString('hex');
    else if (id === 2) span.spanId = bytes.toString('hex');
    else if (id === 4) span.parentId = bytes.toString('hex');
    else if (id === 5) span.name = bytes.toString('utf8');
    else if (id === 6) span.kind = number;
    else if (id === 7) span.start = nanoseconds(bytes);
    else if (id === 8) span.end = nanoseconds(bytes);
    else if (id === 9) attributes.set(...keyValue(bytes));
    else if (id === 11) {
      const event = { name: '', attributes: new Map<string, Value>() };
      for (const field of fields(bytes)) {
        if (field.id === 2) event.name = field.bytes.toString('utf8');
        else if (field.id === 3) event.attributes.set(...keyValue(field.bytes));
      }
      span.events.push(event);
    } else if (id === 15) {
      for (const field of fields(bytes)) {
        if (field.id === 2) span.statusMessage = field.bytes.toString('utf8');
        else if (field.id === 3) span.failed = field.number === STATUS_ERROR;
      }
    } else if (id === 16) span.flags = bytes.readUInt32LE();
  }
  return span;
}

// --- JSON ----------------------------------------------------------------------------------------

type Json = Record<string, unknown>;

const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);
const string = (value: unknown) => (typeof value === 'string' ? value : '');
/** 64-bit numbers are strings in OTLP's JSON. */
const number = (value: unknown) => {
  const result = typeof value === 'string' && value !== '' ? Number(value) : value;
  return typeof result === 'number' && Number.isFinite(result) ? result : 0;
};

function jsonValue(input: unknown, depth = 0): Value {
  if (depth > MAX_DEPTH) throw new MalformedError();
  const value = object(input);
  if (typeof value.stringValue === 'string') return value.stringValue;
  if (typeof value.boolValue === 'boolean') return value.boolValue;
  if (value.intValue !== undefined) return number(value.intValue);
  if (value.doubleValue !== undefined) return number(value.doubleValue);
  if (value.arrayValue !== undefined)
    return list(object(value.arrayValue).values).map((item) => jsonValue(item, depth + 1));
  if (value.kvlistValue !== undefined)
    return Object.fromEntries(jsonAttributes(object(value.kvlistValue).values, depth + 1));
  return null;
}

const jsonAttributes = (input: unknown, depth = 0) =>
  new Map(list(input).map((entry) => [string(entry.key), jsonValue(entry.value, depth)] as const));

function fromJson(body: Buffer): Decoded {
  const collector = new Collector();
  const root = JSON.parse(body.toString('utf8')) as unknown;
  if (!Array.isArray(object(root).resourceSpans)) throw new MalformedError();
  for (const resourceSpans of list(object(root).resourceSpans)) {
    const resource = jsonAttributes(object(resourceSpans.resource).attributes);
    for (const group of list(resourceSpans.scopeSpans)) {
      const scope = string(object(group.scope).name);
      for (const span of list(group.spans)) collector.add(jsonSpan(span), scope, resource);
    }
  }
  return collector.result;
}

function jsonSpan(span: Json): RawSpan {
  const status = object(span.status);
  return {
    traceId: string(span.traceId).toLowerCase(),
    spanId: string(span.spanId).toLowerCase(),
    parentId: string(span.parentSpanId).toLowerCase(),
    name: string(span.name),
    kind: number(span.kind),
    flags: number(span.flags),
    start: number(span.startTimeUnixNano) / 1e6,
    end: number(span.endTimeUnixNano) / 1e6,
    attributes: jsonAttributes(span.attributes),
    events: list(span.events).map((event) => ({
      name: string(event.name),
      attributes: jsonAttributes(event.attributes),
    })),
    failed: number(status.code) === STATUS_ERROR,
    statusMessage: string(status.message),
  };
}
