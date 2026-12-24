import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoredEvent } from '@missionglass/event-protocol';
import type { MissionSummary, Project } from '@missionglass/shared';
import { harness } from './helpers';

const recording = (file: string) =>
  readFileSync(new URL(`../../../packages/opentelemetry/test/recordings/${file}`, import.meta.url));
const PYTHON = recording('pydantic-ai.bin');
const NODE = recording('ai-sdk.json');
const PROTOBUF = 'application/x-protobuf';

type Harness = Awaited<ReturnType<typeof harness>>;
let app: Harness;
afterEach(() => app.server.close());

const capture = (all: boolean) => ({
  capture: { messageContent: all, toolInputs: all, toolOutputs: all },
});
const post = (
  key: string,
  body: NonNullable<RequestInit['body']>,
  headers: Record<string, string> = {},
) =>
  fetch(`${app.server.endpoint}/v1/traces`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': PROTOBUF, ...headers },
    body,
  });
/** Reads what has arrived, without waiting for the short silence. */
const read = () => app.server.tracing.read(Date.now() + 1000);
const missions = (id: string) => app.get<MissionSummary[]>(`/api/projects/${id}/missions`);
const events = (id: string) => app.get<StoredEvent[]>(`/api/projects/${id}/events`);
const messages = async (id: string) =>
  (await events(id)).filter((e) => e.eventType === 'agent.message.sent');

describe('POST /v1/traces', () => {
  it('turns a trace into a mission', async () => {
    app = await harness();
    const { id, key } = await app.project(capture(true));
    const response = await post(key, PYTHON);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(PROTOBUF);
    expect((await response.arrayBuffer()).byteLength).toBe(0);
    read();
    expect(await missions(id)).toMatchObject([
      { goal: 'What should I pack for Pune?', status: 'completed', agentCount: 2 },
    ]);
    expect((await messages(id)).map((e) => e.payload?.message)).toEqual([
      'What should I pack for Pune?',
      'How is Pune today?',
      'Sunny, 24 degrees.',
      'Take sunglasses to Pune.',
    ]);
  });

  it('stores no texts unless the project keeps them', async () => {
    app = await harness();
    const { id, key } = await app.project(capture(false));
    await post(key, PYTHON);
    read();
    const stored = JSON.stringify([await events(id), await missions(id)]);
    expect(stored).not.toMatch(/sunglasses|How is Pune|Sunny/);
    expect((await messages(id))[0]!.payload).toMatchObject({ withheld: ['message'] });
    expect((await missions(id))[0]!.goal).toBe('travel_planner run');
  });

  it('takes JSON, compressed bodies and bodies of unknown length', async () => {
    app = await harness();
    const first = await app.project();
    const answer = await post(first.key, NODE, { 'Content-Type': 'application/json' });
    expect(await answer.json()).toEqual({});
    read();
    expect(await missions(first.id)).toHaveLength(1);

    const second = await app.project();
    await post(second.key, gzipSync(PYTHON), { 'Content-Encoding': 'gzip' });
    read();
    expect(await missions(second.id)).toHaveLength(1);

    const third = await app.project();
    const status = await new Promise((resolve, reject) => {
      const chunked = httpRequest(
        `${app.server.endpoint}/v1/traces`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${third.key}`, 'Content-Type': PROTOBUF },
        },
        (response) => resolve(response.resume().statusCode),
      ).on('error', reject);
      chunked.write(PYTHON.subarray(0, 5000));
      chunked.end(PYTHON.subarray(5000));
    });
    expect(status).toBe(200);
    read();
    expect(await missions(third.id)).toHaveLength(1);
  });

  it('takes the key without a space, for environment variables', async () => {
    app = await harness();
    const { key } = await app.project();
    const send = (headers: Record<string, string>) =>
      fetch(`${app.server.endpoint}/v1/traces`, {
        method: 'POST',
        headers: { 'Content-Type': PROTOBUF, ...headers },
        body: PYTHON,
      });
    expect((await send({ 'x-missionglass-key': key })).status).toBe(200);
    expect((await send({ 'x-missionglass-key': `${key}x` })).status).toBe(401);
    expect((await send({})).status).toBe(401);
  });

  it('shows on the connect screen that the program is connected', async () => {
    app = await harness();
    const { id, key } = await app.project();
    await post(key, '{"resourceSpans":[]}', { 'Content-Type': 'application/json' });
    const [project] = (await app.get<Project[]>('/api/projects')).filter((p) => p.id === id);
    expect(project!.lastPingAt).not.toBeNull();
    expect(project!.lastEventAt).toBeNull();
  });

  it('stores nothing twice when an exporter repeats itself, even after a restart', async () => {
    app = await harness();
    const { id, key } = await app.project();
    await post(key, PYTHON);
    read();
    const before = await events(id);
    app.server.tracing.forget(id);
    await post(key, PYTHON);
    read();
    expect(await events(id)).toEqual(before);
  });

  it('says how many spans it could not use', async () => {
    app = await harness();
    const { key } = await app.project();
    const body = { resourceSpans: [{ scopeSpans: [{ spans: Array(300).fill({}) }] }] };
    const json = await post(key, JSON.stringify(body), { 'Content-Type': 'application/json' });
    expect(await json.json()).toMatchObject({ partialSuccess: { rejectedSpans: '300' } });

    // The same in Protocol Buffers: 300 spans without anything in them.
    const spans = Buffer.concat(Array(300).fill(Buffer.from([0x12, 0])));
    const sized = (tag: number, content: Buffer) =>
      Buffer.concat([
        Buffer.from([tag, (content.length & 127) | 128, content.length >> 7]),
        content,
      ]);
    const binary = await post(key, sized(0x0a, sized(0x12, spans)));
    const answer = Buffer.from(await binary.arrayBuffer());
    expect([...answer.subarray(2, 5)]).toEqual([0x08, 0xac, 0x02]); // 300
    expect(answer.toString()).toContain('Some spans have no valid id or time');
  });

  it.each([
    ['a damaged body', Buffer.from([0xff, 0xff]), {}, 400],
    ['damaged compression', PYTHON, { 'Content-Encoding': 'gzip' }, 400],
    ['another compression', PYTHON, { 'Content-Encoding': 'br' }, 415],
    ['another type', Buffer.from('x'), { 'Content-Type': 'text/plain' }, 415],
    ['a page of another website', PYTHON, { Origin: 'https://example.com' }, 403],
    [
      'a small body that becomes too large',
      gzipSync(Buffer.alloc(21 * 1024 * 1024)),
      { 'Content-Encoding': 'gzip' },
      413,
    ],
  ])('refuses %s', async (_what, body, headers, status) => {
    app = await harness();
    const { id, key } = await app.project();
    expect((await post(key, body, headers as Record<string, string>)).status).toBe(status);
    expect(await missions(id)).toEqual([]);
  });

  it('refuses a body that is too large before it has arrived', async () => {
    app = await harness();
    const { key } = await app.project();
    const status = await new Promise((resolve, reject) => {
      const headers = {
        Authorization: `Bearer ${key}`,
        'Content-Type': PROTOBUF,
        'Content-Length': 21 * 1024 * 1024,
      };
      const large = httpRequest(
        `${app.server.endpoint}/v1/traces`,
        { method: 'POST', headers },
        (response) => {
          resolve(response.statusCode);
          large.destroy();
        },
      ).on('error', reject);
      large.flushHeaders();
    });
    expect(status).toBe(413);
  });

  it('forgets open runs when the data of a project is deleted', async () => {
    app = await harness();
    const { id, key } = await app.project();
    await post(key, PYTHON);
    await app.request('DELETE', '/api/data');
    read();
    expect(app.server.core.repo.getProject(id)).toBeNull();
  });

  it('shows a run by itself a moment after it arrived', async () => {
    app = await harness({ timers: true });
    const { id, key } = await app.project();
    await post(key, PYTHON);
    await vi.waitFor(async () => expect(await missions(id)).toHaveLength(1), 3000);
  });
});
