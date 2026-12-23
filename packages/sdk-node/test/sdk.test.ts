import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseEvent } from '@missionglass/event-protocol';
import {
  Missionglass,
  type MissionglassError,
  type MissionglassEvent,
  type MissionglassOptions,
} from '../src/index';

let server: Server;
let endpoint: string;
let batches: MissionglassEvent[][];
let answers: { status: number; body?: object }[];
let errors: MissionglassError[];

beforeEach(async () => {
  batches = [];
  answers = [];
  errors = [];
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += String(chunk)));
    request.on('end', () => {
      if (body) batches.push((JSON.parse(body) as { events: MissionglassEvent[] }).events);
      const answer = answers.shift() ?? { status: 202, body: { rejected: [] } };
      response.writeHead(answer.status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(answer.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const client = (options: MissionglassOptions = {}) =>
  new Missionglass({
    endpoint,
    projectId: 'p',
    apiKey: 'k',
    onError: (e) => errors.push(e),
    ...options,
  });
const sent = () => batches.flat();

it('sends events that the protocol accepts', async () => {
  const glass = client({ capture: { messageContent: true, toolInputs: true, toolOutputs: true } });
  await glass.startMission({ goal: 'G', name: 'N' });
  await glass.registerAgent({ id: 'a', name: 'A', role: 'R', provider: 'anthropic' });
  await glass.startAgent('a');
  await glass.message({ from: 'a', to: 'b', message: 'hi', usage: { inputTokens: 1 } });
  await glass.handoff({ from: 'a', to: 'b', message: 'yours' });
  expect(await glass.tool({ agentId: 'b', toolName: 't', input: { x: 1 } }, () => 42)).toBe(42);
  await glass.setStatus('b', 'waiting');
  await glass.failAgent('b', new TypeError('bad'));
  await glass.completeAgent('a');
  await glass.completeMission();
  await glass.close();
  expect(sent()).toHaveLength(11);
  for (const event of sent()) expect(parseEvent(event)).toMatchObject({ ok: true });
  expect(errors).toEqual([]);
});

describe('privacy', () => {
  it('keeps content in the process by default', async () => {
    const glass = client();
    await glass.startMission({ goal: 'G' });
    await glass.message({ from: 'a', to: 'b', message: 'private words' });
    await glass.message({ from: 'a', to: 'b', message: 'Private  words' });
    await glass.tool({ agentId: 'a', toolName: 't', input: 'private in' }, () => 'private out');
    await glass.close();
    expect(JSON.stringify(sent()).toLowerCase()).not.toContain('private');
    const [, first, second] = sent();
    expect(first!.payload).toMatchObject({ withheld: ['message'] });
    expect(first!.payload!.fingerprint).toBe(second!.payload!.fingerprint);
  });

  it('redacts secrets in content, errors and attributes', async () => {
    const glass = client({ capture: { messageContent: true } });
    await glass.startMission({ goal: 'G', attributes: { apiKey: 'abc' } });
    await glass.message({ from: 'a', to: 'b', message: 'key sk-abcdefghijklmnopqrstuv' });
    await glass.failAgent('a', new Error('login with password=hunter2hunter2 failed'));
    await glass.close();
    expect(JSON.stringify(sent())).not.toMatch(/abcdefghijkl|hunter2|"abc"/);
  });

  it('refuses to send over plain http to another machine', () => {
    expect(() => client({ endpoint: 'http://example.com' })).toThrow(/https/);
    expect(() => client({ endpoint: 'http://127.0.0.1.example.com' })).toThrow(/https/);
  });
});

describe('delivery', () => {
  it('retries server errors with the same event ids', async () => {
    answers = [{ status: 503 }, { status: 503 }];
    const glass = client();
    await glass.startMission({ goal: 'G' });
    await glass.flush();
    expect(batches).toHaveLength(3);
    expect(new Set(sent().map((e) => e.eventId)).size).toBe(1);
    expect(errors).toEqual([]);
  });

  it('gives up after maxRetries and reports the loss', async () => {
    answers = [{ status: 500 }, { status: 500 }];
    const glass = client({ maxRetries: 1 });
    await glass.startMission({ goal: 'G' });
    await glass.flush();
    expect(batches).toHaveLength(2);
    expect(errors).toMatchObject([{ droppedEvents: 1 }]);
  });

  it('does not retry a wrong key', async () => {
    answers = [{ status: 401 }];
    const glass = client();
    await glass.startMission({ goal: 'G' });
    await glass.flush();
    expect(batches).toHaveLength(1);
    expect(errors[0]!.message).toContain('API key');
  });

  it('reports events the server rejected', async () => {
    answers = [{ status: 422, body: { rejected: [{ errors: ['agentId: bad'] }] } }];
    const glass = client();
    await glass.startMission({ goal: 'G' });
    await glass.flush();
    expect(errors[0]!.message).toContain('agentId: bad');
  });

  it('splits large buffers into batches and keeps their order', async () => {
    const glass = client({ capture: { messageContent: true } });
    await glass.startMission({ goal: 'G' });
    for (let i = 0; i < 250; i++) await glass.message({ from: 'a', to: 'b', message: String(i) });
    await glass.close();
    expect(batches.map((b) => b.length)).toEqual([100, 100, 51]);
    expect(
      sent()
        .slice(1)
        .map((e) => Number(e.payload!.message)),
    ).toEqual([...Array(250).keys()]);
  });

  it('bounds memory when the buffer is full', async () => {
    const glass = client({ bufferSize: 2, flushIntervalMs: 60_000 });
    await glass.startMission({ goal: 'G' });
    expect(await glass.startAgent('a')).toBeTruthy();
    expect(await glass.startAgent('b')).toBeNull();
    expect(await glass.startAgent('c')).toBeNull();
    await glass.close();
    expect(sent()).toHaveLength(2);
    expect(errors.reduce((n, e) => n + e.droppedEvents, 0)).toBe(2);
  });
});

describe('failures stay out of the agent', () => {
  it('never throws from track', async () => {
    const glass = client({
      onError: (e) => {
        errors.push(e);
        throw new Error('broken handler');
      },
    });
    expect(await glass.startAgent('a')).toBeNull();
    await glass.startMission({ goal: 'G' });
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    await glass.tool({ agentId: 'a', toolName: 't', input: loop }, () => 1);
    await glass.close();
    expect(await glass.startAgent('a')).toBeNull();
    expect(errors).toHaveLength(2);
  });

  it('passes tool errors through and records them', async () => {
    const glass = client();
    await glass.startMission({ goal: 'G' });
    const boom = new Error('boom');
    await expect(
      glass.tool({ agentId: 'a', toolName: 't' }, () => Promise.reject(boom)),
    ).rejects.toBe(boom);
    await glass.close();
    expect(sent().at(-1)!.payload).toMatchObject({ error: { message: 'boom' } });
  });

  it('closes within its deadline when Missionglass is not running', async () => {
    const glass = client({ endpoint: 'http://127.0.0.1:9', maxRetries: 100, closeTimeoutMs: 300 });
    await glass.startMission({ goal: 'G' });
    const started = Date.now();
    await glass.close();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(errors.at(-1)!.droppedEvents).toBe(1);
    await expect(glass.ping()).rejects.toThrow(/Is the app open/);
  });
});

it('treats an empty address as missing and explains a broken one', () => {
  expect(client({ endpoint: '' }).endpoint).toBe('http://127.0.0.1:47318');
  expect(() => client({ endpoint: 'localhost' })).toThrow(/not a web address/);
});
