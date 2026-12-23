import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseEvent } from '@agentradar/event-protocol';
import {
  AgentRadar,
  type AgentRadarError,
  type AgentRadarEvent,
  type AgentRadarOptions,
} from '../src/index';

let server: Server;
let endpoint: string;
let batches: AgentRadarEvent[][];
let answers: { status: number; body?: object }[];
let errors: AgentRadarError[];

beforeEach(async () => {
  batches = [];
  answers = [];
  errors = [];
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += String(chunk)));
    request.on('end', () => {
      if (body) batches.push((JSON.parse(body) as { events: AgentRadarEvent[] }).events);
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

const client = (options: AgentRadarOptions = {}) =>
  new AgentRadar({
    endpoint,
    projectId: 'p',
    apiKey: 'k',
    onError: (e) => errors.push(e),
    ...options,
  });
const sent = () => batches.flat();

it('sends events that the protocol accepts', async () => {
  const radar = client({ capture: { messageContent: true, toolInputs: true, toolOutputs: true } });
  await radar.startMission({ goal: 'G', name: 'N' });
  await radar.registerAgent({ id: 'a', name: 'A', role: 'R', provider: 'anthropic' });
  await radar.startAgent('a');
  await radar.message({ from: 'a', to: 'b', message: 'hi', usage: { inputTokens: 1 } });
  await radar.handoff({ from: 'a', to: 'b', message: 'yours' });
  expect(await radar.tool({ agentId: 'b', toolName: 't', input: { x: 1 } }, () => 42)).toBe(42);
  await radar.setStatus('b', 'waiting');
  await radar.failAgent('b', new TypeError('bad'));
  await radar.completeAgent('a');
  await radar.completeMission();
  await radar.close();
  expect(sent()).toHaveLength(11);
  for (const event of sent()) expect(parseEvent(event)).toMatchObject({ ok: true });
  expect(errors).toEqual([]);
});

describe('privacy', () => {
  it('keeps content in the process by default', async () => {
    const radar = client();
    await radar.startMission({ goal: 'G' });
    await radar.message({ from: 'a', to: 'b', message: 'private words' });
    await radar.message({ from: 'a', to: 'b', message: 'Private  words' });
    await radar.tool({ agentId: 'a', toolName: 't', input: 'private in' }, () => 'private out');
    await radar.close();
    expect(JSON.stringify(sent()).toLowerCase()).not.toContain('private');
    const [, first, second] = sent();
    expect(first!.payload).toMatchObject({ withheld: ['message'] });
    expect(first!.payload!.fingerprint).toBe(second!.payload!.fingerprint);
  });

  it('redacts secrets in content, errors and attributes', async () => {
    const radar = client({ capture: { messageContent: true } });
    await radar.startMission({ goal: 'G', attributes: { apiKey: 'abc' } });
    await radar.message({ from: 'a', to: 'b', message: 'key sk-abcdefghijklmnopqrstuv' });
    await radar.failAgent('a', new Error('login with password=hunter2hunter2 failed'));
    await radar.close();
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
    const radar = client();
    await radar.startMission({ goal: 'G' });
    await radar.flush();
    expect(batches).toHaveLength(3);
    expect(new Set(sent().map((e) => e.eventId)).size).toBe(1);
    expect(errors).toEqual([]);
  });

  it('gives up after maxRetries and reports the loss', async () => {
    answers = [{ status: 500 }, { status: 500 }];
    const radar = client({ maxRetries: 1 });
    await radar.startMission({ goal: 'G' });
    await radar.flush();
    expect(batches).toHaveLength(2);
    expect(errors).toMatchObject([{ droppedEvents: 1 }]);
  });

  it('does not retry a wrong key', async () => {
    answers = [{ status: 401 }];
    const radar = client();
    await radar.startMission({ goal: 'G' });
    await radar.flush();
    expect(batches).toHaveLength(1);
    expect(errors[0]!.message).toContain('API key');
  });

  it('reports events the server rejected', async () => {
    answers = [{ status: 422, body: { rejected: [{ errors: ['agentId: bad'] }] } }];
    const radar = client();
    await radar.startMission({ goal: 'G' });
    await radar.flush();
    expect(errors[0]!.message).toContain('agentId: bad');
  });

  it('splits large buffers into batches and keeps their order', async () => {
    const radar = client({ capture: { messageContent: true } });
    await radar.startMission({ goal: 'G' });
    for (let i = 0; i < 250; i++) await radar.message({ from: 'a', to: 'b', message: String(i) });
    await radar.close();
    expect(batches.map((b) => b.length)).toEqual([100, 100, 51]);
    expect(
      sent()
        .slice(1)
        .map((e) => Number(e.payload!.message)),
    ).toEqual([...Array(250).keys()]);
  });

  it('bounds memory when the buffer is full', async () => {
    const radar = client({ bufferSize: 2, flushIntervalMs: 60_000 });
    await radar.startMission({ goal: 'G' });
    expect(await radar.startAgent('a')).toBeTruthy();
    expect(await radar.startAgent('b')).toBeNull();
    expect(await radar.startAgent('c')).toBeNull();
    await radar.close();
    expect(sent()).toHaveLength(2);
    expect(errors.reduce((n, e) => n + e.droppedEvents, 0)).toBe(2);
  });
});

describe('failures stay out of the agent', () => {
  it('never throws from track', async () => {
    const radar = client({
      onError: (e) => {
        errors.push(e);
        throw new Error('broken handler');
      },
    });
    expect(await radar.startAgent('a')).toBeNull();
    await radar.startMission({ goal: 'G' });
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    await radar.tool({ agentId: 'a', toolName: 't', input: loop }, () => 1);
    await radar.close();
    expect(await radar.startAgent('a')).toBeNull();
    expect(errors).toHaveLength(2);
  });

  it('passes tool errors through and records them', async () => {
    const radar = client();
    await radar.startMission({ goal: 'G' });
    const boom = new Error('boom');
    await expect(
      radar.tool({ agentId: 'a', toolName: 't' }, () => Promise.reject(boom)),
    ).rejects.toBe(boom);
    await radar.close();
    expect(sent().at(-1)!.payload).toMatchObject({ error: { message: 'boom' } });
  });

  it('closes within its deadline when AgentRadar is not running', async () => {
    const radar = client({ endpoint: 'http://127.0.0.1:9', maxRetries: 100, closeTimeoutMs: 300 });
    await radar.startMission({ goal: 'G' });
    const started = Date.now();
    await radar.close();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(errors.at(-1)!.droppedEvents).toBe(1);
    await expect(radar.ping()).rejects.toThrow(/Is the app open/);
  });
});

it('treats an empty address as missing and explains a broken one', () => {
  expect(client({ endpoint: '' }).endpoint).toBe('http://127.0.0.1:47318');
  expect(() => client({ endpoint: 'localhost' })).toThrow(/not a web address/);
});
