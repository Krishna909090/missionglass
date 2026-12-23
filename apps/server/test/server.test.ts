import { request as httpRequest } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { StoredEvent } from '@missionglass/event-protocol';
import type {
  Alert,
  IngestResult,
  LiveMessage,
  MissionSummary,
  Project,
} from '@missionglass/shared';
import { event, harness, ORIGIN, TOKEN } from './helpers';

let h: Awaited<ReturnType<typeof harness>>;
beforeEach(async () => {
  h = await harness({ demoSpeed: 500 });
});
afterEach(() => h.server.close());

const until = async (check: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out');
};

describe('access', () => {
  it('needs the admin token for the UI API', async () => {
    for (const header of ['', 'Bearer wrong', `Bearer ${'x'.repeat(40)}`])
      expect(
        (await h.request('GET', '/api/projects', undefined, { Authorization: header })).status,
      ).toBe(401);
  });

  it('keeps project keys and the admin token apart', async () => {
    const { id, key } = await h.project();
    expect(
      (await h.request('GET', '/api/projects', undefined, { Authorization: `Bearer ${key}` }))
        .status,
    ).toBe(401);
    expect((await h.send(TOKEN, [event(id)])).status).toBe(401);
  });

  it('refuses other websites, even with a valid token', async () => {
    const { id, key } = await h.project();
    const evil = { Origin: 'https://evil.example' };
    expect((await h.request('GET', '/api/projects', undefined, evil)).status).toBe(403);
    expect((await h.request('OPTIONS', '/v1/events', undefined, evil)).status).toBe(403);
    expect(
      (
        await h.request(
          'POST',
          '/v1/events',
          { events: [event(id)] },
          { ...evil, Authorization: `Bearer ${key}` },
        )
      ).status,
    ).toBe(403);
    const own = await h.request('GET', '/api/projects', undefined, { Origin: ORIGIN });
    expect(own.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('refuses a foreign Host header (DNS rebinding)', async () => {
    const status = await new Promise((resolve, reject) => {
      httpRequest(
        {
          host: '127.0.0.1',
          port: h.server.port,
          path: '/health',
          headers: { Host: 'evil.example' },
        },
        (r) => {
          r.resume();
          resolve(r.statusCode);
        },
      )
        .on('error', reject)
        .end();
    });
    expect(status).toBe(403);
  });

  it('replaces a key and never returns the old one', async () => {
    const { id, key } = await h.project();
    const next = (await (await h.request('POST', `/api/projects/${id}/key`)).json()) as {
      key: string;
    };
    expect((await h.send(key, [event(id)])).status).toBe(401);
    expect((await h.send(next.key, [event(id)])).status).toBe(202);
    expect(JSON.stringify(await h.get('/api/projects'))).not.toContain(next.key);
  });
});

describe('ingestion', () => {
  it('reports accepted, duplicate and rejected events separately', async () => {
    const { id, key } = await h.project();
    const good = event(id);
    const response = await h.send(key, [good, good, { nonsense: true }, event('other-project')]);
    expect(response.status).toBe(202);
    const result = (await response.json()) as IngestResult;
    expect(result).toMatchObject({ accepted: 1, duplicates: 1 });
    expect(result.rejected.map((r) => r.index)).toEqual([2, 3]);
    expect((await h.send(key, [{}])).status).toBe(422);
    expect((await h.send(key, [])).status).toBe(400);
  });

  it('stores metadata only by default', async () => {
    const { id, key } = await h.project();
    await h.send(key, [event(id, { payload: { message: 'private words' } })]);
    const text = JSON.stringify(await h.get(`/api/projects/${id}/events`));
    expect(text).not.toContain('private words');
    expect(text).toContain('"withheld":["message"]');
    expect(text).toContain('"fingerprint"');
    expect(await h.get(`/api/projects/${id}/events?q=private`)).toEqual([]);
  });

  it('redacts secrets and filters attributes before storing', async () => {
    const { id, key } = await h.project({
      capture: { messageContent: true, attributeAllowlist: ['team'] },
    });
    await h.send(key, [
      event(id, {
        payload: { message: 'use sk-abcdefghijklmnopqrstuv please' },
        attributes: { team: 'core', internal: 'x' },
      }),
    ]);
    const [stored] = await h.get<StoredEvent[]>(`/api/projects/${id}/events`);
    expect(stored!.payload).toMatchObject({
      message: 'use [REDACTED:api-key] please',
      redactions: 1,
    });
    expect(stored!.attributes).toEqual({ team: 'core' });
  });

  it('limits request size and rate', async () => {
    await h.server.close();
    h = await harness({ ingestRequestsPerMinute: 3 });
    const { id, key } = await h.project();
    // Only the header is sent: the server must refuse before it reads a large body.
    const tooLarge = await new Promise((resolve, reject) => {
      const request = httpRequest(`${h.server.endpoint}/v1/events`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Content-Length': 3_000_000,
        },
      });
      request.on('response', (response) => {
        resolve(response.statusCode);
        request.destroy();
      });
      request.on('error', reject);
      request.flushHeaders();
    });
    expect(tooLarge).toBe(413);
    await h.send(key, [event(id)]);
    await h.send(key, [event(id)]);
    const limited = await h.send(key, [event(id)]);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
  });
});

describe('monitoring', () => {
  it('raises a loop alert whose evidence can be opened, in metadata-only mode', async () => {
    const { id, key } = await h.project();
    const loop = [1, 2, 3].map(() => event(id, { payload: { message: 'Please fix the test' } }));
    await h.send(key, loop);
    h.server.core.runChecks();
    const [alert] = await h.get<Alert[]>('/api/alerts');
    expect(alert).toMatchObject({ rule: 'repeated_message', status: 'open', basis: 'rule' });
    const stored = await h.get<StoredEvent[]>(`/api/projects/${id}/events`);
    expect(alert!.evidence).toEqual(stored.map((e) => e.eventId));
    const response = await h.request('PATCH', `/api/alerts/${alert!.id}`, {
      status: 'acknowledged',
      note: 'Seen',
    });
    expect(await response.json()).toMatchObject({ status: 'acknowledged', note: 'Seen' });
  });

  it('names agents in alerts, even when they were registered long before', async () => {
    const { id, key } = await h.project();
    const register = (agentId: string, agentName: string) =>
      event(id, { eventType: 'agent.registered', agentId, payload: { agentName } });
    await h.send(key, [register('dev-1', 'Developer'), register('rev-1', 'Reviewer')]);
    h.server.core.runChecks();
    // Rules see the newest 1,000 events only, so the registrations are out of their sight here.
    for (let sent = 0; sent < 1000; sent += 100)
      h.server.core.ingest(
        h.server.core.repo.getProject(id)!,
        Array.from({ length: 100 }, (_, i) =>
          event(id, {
            agentId: 'dev-1',
            receiverAgentId: 'rev-1',
            payload: { message: i < 3 ? 'Ready for review' : `Update ${sent + i}` },
          }),
        ),
      );
    h.server.core.runChecks();
    const titles = (await h.get<Alert[]>('/api/alerts')).map((a) => a.title);
    expect(titles).toEqual(['Developer keeps sending Reviewer the same message']);
  });

  it('raises one stall alert, and none once the mission has ended', async () => {
    const { id, key } = await h.project();
    await h.send(key, [event(id)]);
    h.server.core.runTimeChecks(Date.now() + 60_000);
    expect(await h.get('/api/alerts')).toEqual([]);
    h.server.core.runTimeChecks(Date.now() + 130_000);
    h.server.core.runTimeChecks(Date.now() + 140_000);
    expect(await h.get<Alert[]>('/api/alerts')).toMatchObject([{ rule: 'stalled' }]);
    await h.send(key, [event(id, { eventType: 'mission.completed', missionId: 'm' })]);
    h.server.core.runTimeChecks(Date.now() + 500_000);
    expect(await h.get<Alert[]>('/api/alerts')).toHaveLength(1);
  });
});

describe('live updates', () => {
  const connect = (token: string, origin = ORIGIN) => {
    const ws = new WebSocket(`ws://127.0.0.1:${h.server.port}/live`, { origin });
    const messages: LiveMessage[] = [];
    ws.on('open', () => ws.send(JSON.stringify({ token })));
    ws.on('message', (data) => messages.push(JSON.parse(String(data)) as LiveMessage));
    const closed = new Promise<number>((resolve) => {
      ws.on('close', resolve);
      ws.on('error', () => resolve(-1));
    });
    return { ws, messages, closed };
  };

  it('delivers stored events and mission summaries', async () => {
    const { id, key } = await h.project();
    const { messages } = connect(TOKEN);
    await until(() => messages.some((m) => m.type === 'ready'));
    const sent = event(id);
    await h.send(key, [sent]);
    await until(() => messages.some((m) => m.type === 'mission'));
    expect(messages.find((m) => m.type === 'event')).toMatchObject({
      event: { eventId: sent.eventId },
    });
  });

  it('refuses a wrong token and a foreign origin', async () => {
    expect(await connect('wrong').closed).toBe(4401);
    expect(await connect(TOKEN, 'https://evil.example').closed).toBe(-1);
  });
});

describe('data control', () => {
  it('exports and deletes a project', async () => {
    const { id, key } = await h.project();
    await h.send(key, [event(id), event(id)]);
    const lines = (await (await h.request('GET', `/api/projects/${id}/export`)).text())
      .trim()
      .split('\n');
    expect(lines.map((l) => (JSON.parse(l) as { type: string }).type)).toEqual([
      'project',
      'mission',
      'event',
      'event',
    ]);
    expect((await h.request('DELETE', `/api/projects/${id}`)).status).toBe(204);
    expect((await h.request('GET', `/api/projects/${id}/events`)).status).toBe(404);
    expect((await h.send(key, [event(id)])).status).toBe(401);
  });

  it('deletes everything', async () => {
    await h.project();
    expect((await h.request('DELETE', '/api/data')).status).toBe(204);
    expect(await h.get('/api/projects')).toEqual([]);
  });

  it('validates settings', async () => {
    const { id } = await h.project();
    expect((await h.request('PATCH', `/api/projects/${id}`, { retentionDays: 0 })).status).toBe(
      400,
    );
    expect((await h.request('PATCH', `/api/projects/${id}`, { isDemo: true })).status).toBe(400);
  });
});

it('plays the demo apart from real projects and labels it as simulated', async () => {
  const real = await h.project();
  const { projectId, missionId } = (await (await h.request('POST', '/api/demo')).json()) as Record<
    string,
    string
  >;
  await until(
    async () =>
      (await h.get<MissionSummary>(`/api/projects/${projectId}/missions/${missionId}`)).status ===
      'completed',
  );
  h.server.core.runChecks();
  const events = await h.get<StoredEvent[]>(`/api/projects/${projectId}/events`);
  expect(events.length).toBeGreaterThan(30);
  expect(events.every((e) => e.attributes?.simulated === true)).toBe(true);
  const alerts = await h.get<Alert[]>('/api/alerts');
  expect(alerts.map((a) => [a.rule, a.basis]).sort()).toEqual([
    ['potential_goal_drift', 'simulated'],
    ['repeated_message', 'rule'],
  ]);
  const ids = new Set(events.map((e) => e.eventId));
  expect(alerts.flatMap((a) => a.evidence).every((id) => ids.has(id))).toBe(true);
  expect(await h.get(`/api/projects/${real.id}/events`)).toEqual([]);
  expect((await h.request('POST', `/api/projects/${projectId}/key`)).status).toBe(409);
  const demo = (await h.get<Project[]>('/api/projects')).find((p) => p.isDemo);
  expect(demo?.keyPrefix).toBeNull();
});
