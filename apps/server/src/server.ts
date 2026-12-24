import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { CLIENT_EVENT_TYPES, idSchema, LIMITS } from '@missionglass/event-protocol';
import {
  createProjectSchema,
  DEFAULT_SETTINGS,
  updateAlertSchema,
  updateProjectSchema,
  type LiveMessage,
  type PingResult,
  type Project,
  type ServerStatus,
} from '@missionglass/shared';
import { SqliteRepository } from '@missionglass/storage';
import { registerClaudeCode } from './coding';
import { Core } from './core';
import { Demo } from './demo';
import { HttpError, parse } from './http';
import { bearer, hashKey, newProjectKey, projectKey, secretsMatch } from './keys';
import { Tracing } from './tracing';
import { registerWorkforce } from './workforce';

export interface ServerOptions {
  databasePath: string;
  /** Unlocks the UI API. Ingestion uses project keys instead. */
  adminToken: string;
  /** The first port to try; the next nine are tried if it is taken. 0 picks any free port. */
  port: number;
  /** Browser origins allowed to call the API. Requests without an Origin header are not browsers. */
  allowedOrigins: string[];
  version: string;
  demoSpeed?: number;
  /** Turned off in tests that drive the clock themselves. */
  timers?: boolean;
  ingestRequestsPerMinute?: number;
  /** Also show what another process stores in the same database, such as the desktop app. */
  followOtherWriters?: boolean;
}

export interface RunningServer {
  port: number;
  endpoint: string;
  core: Core;
  tracing: Tracing;
  /** How many live connections are open. */
  viewers(): number;
  close(): Promise<void>;
}

const HOST = '127.0.0.1';
const MAX_SOCKET_BACKLOG = 4 * 1024 * 1024;

const eventQuerySchema = z.strictObject({
  missionId: idSchema.optional(),
  agentId: idSchema.optional(),
  type: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(CLIENT_EVENT_TYPES)))
    .optional(),
  q: z.string().max(200).optional(),
  since: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
  after: z.coerce.number().int().nonnegative().optional(),
  take: z.enum(['earliest', 'latest']).default('earliest'),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  if (options.adminToken.length < 32)
    throw new Error('adminToken must have at least 32 characters');
  const repo = new SqliteRepository(options.databasePath);
  const core = new Core(repo);
  const demo = new Demo(core, options.demoSpeed ?? 1);
  const tracing = new Tracing(core);
  const startedAt = new Date().toISOString();
  let endpoint = '';
  let allowedHosts: string[] = [];

  const app = Fastify({ bodyLimit: LIMITS.requestBytes, logger: false });

  /**
   * Any website can send requests to a local port. Checking Host stops DNS rebinding, and checking
   * Origin stops pages that are not our own UI, before any credentials are looked at.
   */
  const isTrusted = (host: string | undefined, origin: string | undefined) =>
    allowedHosts.includes(host ?? '') &&
    (origin === undefined || options.allowedOrigins.includes(origin));

  app.addHook('onRequest', async (request, reply) => {
    const { origin, host } = request.headers;
    if (!isTrusted(host, origin)) throw new HttpError(403, 'Request origin is not allowed');
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    if (!origin) return;
    reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
    if (request.method === 'OPTIONS')
      return reply
        .header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE')
        .header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        .header('Access-Control-Max-Age', '600')
        .code(204)
        .send();
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error('Request failed:', error.message);
    return reply
      .code(status)
      .send({ error: status >= 500 ? 'Something went wrong in the local server' : error.message });
  });
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'Not found' }));

  app.get('/health', async () => ({ status: 'ok', version: options.version }));

  // --- Ingestion: authenticated by project key -------------------------------------------------

  const keyProject = (request: FastifyRequest): Project => {
    const secret = projectKey(request.headers);
    const project = secret ? repo.findProjectByKeyHash(hashKey(secret)) : null;
    if (!project) throw new HttpError(401, 'Missing or unknown project key');
    return project;
  };

  await app.register(async (ingestion) => {
    await ingestion.register(rateLimit, {
      max: options.ingestRequestsPerMinute ?? 1200,
      timeWindow: 60_000,
    });
    ingestion.get('/v1/ping', async (request): Promise<PingResult> => {
      const project = keyProject(request);
      repo.recordPing(project.id);
      core.publish({ type: 'projects' });
      const { messageContent, toolInputs, toolOutputs } = project.settings.capture;
      return {
        ok: true,
        projectId: project.id,
        projectName: project.name,
        capture: { messageContent, toolInputs, toolOutputs },
      };
    });
    ingestion.post('/v1/events', async (request, reply) => {
      const project = keyProject(request);
      const { events } = parse(
        z.strictObject({ events: z.array(z.unknown()).min(1).max(LIMITS.batchSize) }),
        request.body,
      );
      const result = core.ingest(project, events);
      const nothingUsable = result.accepted + result.duplicates === 0;
      return reply.code(nothingUsable ? 422 : 202).send(result);
    });
    await ingestion.register((traces) => tracing.routes(traces, keyProject));
    registerClaudeCode(ingestion, core, keyProject);
  });

  // --- UI API: authenticated by the admin token -------------------------------------------------

  await app.register(
    async (api) => {
      api.addHook('onRequest', async (request) => {
        const token = bearer(request.headers.authorization);
        if (!token || !secretsMatch(token, options.adminToken))
          throw new HttpError(401, 'Missing or wrong token');
      });

      const params = (request: FastifyRequest) => request.params as Record<string, string>;
      const projectOf = (request: FastifyRequest) => {
        const project = repo.getProject(params(request).id!);
        if (!project) throw new HttpError(404, 'Project not found');
        return project;
      };

      api.get('/status', async (): Promise<ServerStatus> => ({
        version: options.version,
        endpoint,
        startedAt,
        database: repo.stats(),
        demoRunning: demo.running,
      }));

      api.get('/projects', async () => repo.listProjects());

      api.post('/projects', async (request, reply) => {
        const input = parse(createProjectSchema, request.body);
        const slug = input.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40);
        const id = `${slug || 'project'}-${randomBytes(3).toString('hex')}`;
        const { secret, ...key } = newProjectKey();
        const project = repo.createProject({
          id,
          name: input.name,
          description: input.description,
          isDemo: false,
          key,
          settings: {
            ...DEFAULT_SETTINGS,
            capture: { ...DEFAULT_SETTINGS.capture, messageContent: input.captureMessageContent },
          },
        });
        repo.audit('project.created', id);
        core.publish({ type: 'projects' });
        return reply.code(201).send({ project, key: secret });
      });

      api.patch('/projects/:id', async (request) => {
        const project = projectOf(request);
        const changes = parse(updateProjectSchema, request.body);
        const settings = {
          capture: { ...project.settings.capture, ...changes.capture },
          monitor: { ...project.settings.monitor, ...changes.monitor },
          retentionDays:
            changes.retentionDays === undefined
              ? project.settings.retentionDays
              : changes.retentionDays,
        };
        const updated = repo.updateProject(project.id, {
          ...(changes.name !== undefined && { name: changes.name }),
          ...(changes.description !== undefined && { description: changes.description }),
          settings,
        });
        const changed = Object.entries(changes).flatMap(([section, value]) =>
          value !== null && typeof value === 'object'
            ? Object.keys(value).map((key) => `${section}.${key}`)
            : [section],
        );
        repo.audit('project.updated', `${project.id}: ${changed.join(', ')}`);
        if (changes.retentionDays !== undefined) core.purge();
        core.publish({ type: 'projects' });
        return updated;
      });

      api.post('/projects/:id/key', async (request) => {
        const project = projectOf(request);
        if (project.isDemo)
          throw new HttpError(409, 'The demo workspace cannot receive real events');
        const { secret, ...key } = newProjectKey();
        repo.setProjectKey(project.id, key);
        repo.audit('project.key_replaced', project.id);
        core.publish({ type: 'projects' });
        return { project: repo.getProject(project.id), key: secret };
      });

      api.delete('/projects/:id', async (request, reply) => {
        const project = projectOf(request);
        if (project.isDemo) {
          demo.stop();
          repo.deleteSampleTeams();
        }
        repo.deleteProject(project.id);
        repo.audit('project.deleted', project.id);
        core.publish({ type: 'cleared', projectId: project.id });
        core.publish({ type: 'workforce' });
        return reply.code(204).send();
      });

      api.get('/projects/:id/export', async (request, reply) => {
        const project = projectOf(request);
        repo.audit('project.exported', project.id);
        return reply
          .type('application/x-ndjson')
          .send(Readable.from(exportLines(repo, project), { objectMode: false }));
      });

      api.get('/projects/:id/missions', async (request) =>
        repo.listMissions(projectOf(request).id),
      );

      api.get('/projects/:id/missions/:missionId', async (request) => {
        const mission = repo.getMission(projectOf(request).id, params(request).missionId!);
        if (!mission) throw new HttpError(404, 'Mission not found');
        return mission;
      });

      api.delete('/projects/:id/missions/:missionId', async (request, reply) => {
        const project = projectOf(request);
        const { missionId } = params(request);
        if (project.isDemo) demo.stop();
        if (!repo.deleteMission(project.id, missionId!))
          throw new HttpError(404, 'Mission not found');
        repo.audit('mission.deleted', `${project.id}/${missionId}`);
        core.publish({ type: 'cleared', projectId: project.id, missionId: missionId! });
        return reply.code(204).send();
      });

      api.get('/projects/:id/events', async (request) => {
        const project = projectOf(request);
        const { q, type, after, ...query } = parse(eventQuerySchema, request.query);
        return repo.queryEvents({
          projectId: project.id,
          limit: query.limit,
          take: query.take,
          ...(query.missionId && { missionId: query.missionId }),
          ...(query.agentId && { agentId: query.agentId }),
          ...(query.since && { since: query.since }),
          ...(query.until && { until: query.until }),
          ...(type && { types: type }),
          ...(q && { text: q }),
          ...(after !== undefined && { afterSeq: after }),
        });
      });

      api.get('/alerts', async () => repo.listAlerts());

      api.patch('/alerts/:id', async (request) => {
        const changes = parse(updateAlertSchema, request.body);
        const alert = repo.updateAlert(params(request).id!, {
          ...(changes.status && { status: changes.status }),
          ...(changes.note !== undefined && { note: changes.note }),
        });
        if (!alert) throw new HttpError(404, 'Alert not found');
        core.publish({ type: 'alert', alert });
        core.publishMission(alert.projectId, alert.missionId);
        return alert;
      });

      registerWorkforce(api, repo, core);

      api.post('/demo', async () => demo.start());
      api.get('/audit', async () => repo.listAudit(100));
      api.delete('/data', async (_request, reply: FastifyReply) => {
        const ids = repo.listProjects().map((project) => project.id);
        demo.stop();
        repo.deleteEverything();
        repo.audit('data.deleted', 'all projects');
        for (const projectId of ids) core.publish({ type: 'cleared', projectId });
        core.publish({ type: 'projects' });
        core.publish({ type: 'workforce' });
        return reply.code(204).send();
      });
    },
    { prefix: '/api' },
  );

  // --- Live updates -----------------------------------------------------------------------------

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const live = new Set<WebSocket>();
  app.server.on('upgrade', (request, socket, head) => {
    const { host, origin } = request.headers;
    if (request.url !== '/live' || !isTrusted(host, origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => {
      // Browsers cannot set headers on a WebSocket, so the token comes in the first message.
      const deadline = setTimeout(() => ws.close(4401, 'No token received'), 5000);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        clearTimeout(deadline);
        live.delete(ws);
      });
      ws.once('message', (data) => {
        clearTimeout(deadline);
        let token: unknown;
        try {
          token = (JSON.parse(String(data)) as { token?: unknown } | null)?.token;
        } catch {
          token = undefined;
        }
        if (typeof token !== 'string' || !secretsMatch(token, options.adminToken)) {
          ws.close(4401, 'Wrong token');
          return;
        }
        live.add(ws);
        ws.send(JSON.stringify({ type: 'ready' } satisfies LiveMessage));
      });
    });
  });
  core.subscribe((message) => {
    if (live.size === 0) return;
    const text = JSON.stringify(message);
    for (const ws of live) {
      // A client that cannot keep up is dropped. It reconnects and reloads what it missed.
      if (ws.bufferedAmount > MAX_SOCKET_BACKLOG) ws.terminate();
      else ws.send(text);
    }
  });

  // --- Start and stop ---------------------------------------------------------------------------

  const attempts = options.port === 0 ? 1 : 10;
  for (let i = 0; ; i++) {
    try {
      await app.listen({ host: HOST, port: options.port + i });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || i + 1 >= attempts) {
        repo.close();
        throw error;
      }
    }
  }
  const { port } = app.server.address() as AddressInfo;
  endpoint = `http://${HOST}:${port}`;
  allowedHosts = [`${HOST}:${port}`, `localhost:${port}`];

  const timers: NodeJS.Timeout[] = [];
  if (options.timers !== false) {
    core.purge();
    timers.push(setInterval(() => core.runTimeChecks(), 5000));
    timers.push(setInterval(() => tracing.read(), 250));
    timers.push(setInterval(() => core.purge(), 3_600_000));
    if (options.followOtherWriters) timers.push(setInterval(() => core.followOthers(), 1000));
  }

  return {
    port,
    endpoint,
    core,
    tracing,
    viewers: () => live.size,
    async close() {
      timers.forEach(clearInterval);
      demo.stop();
      core.stop();
      for (const ws of sockets.clients) ws.terminate();
      await app.close();
      repo.close();
    },
  };
}

/** One JSON object per line, read in pages so a large project does not have to fit in memory. */
function* exportLines(repo: SqliteRepository, project: Project): Generator<string> {
  const line = (type: string, data: unknown) => `${JSON.stringify({ type, data })}\n`;
  yield line('project', project);
  for (const mission of repo.listMissions(project.id, 1_000_000)) yield line('mission', mission);
  for (const alert of repo.listAlerts(project.id)) yield line('alert', alert);
  for (const agent of repo.listAgents(project.id)) yield line('agent', agent);
  let afterSeq = 0;
  for (;;) {
    const page = repo.queryEvents({ projectId: project.id, afterSeq, limit: 500 });
    if (page.length === 0) return;
    for (const event of page) yield line('event', event);
    afterSeq = page.at(-1)!.seq;
  }
}
