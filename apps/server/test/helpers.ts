import { randomUUID } from 'node:crypto';
import type { MissionglassEvent } from '@missionglass/event-protocol';
import type { Project, UpdateProject } from '@missionglass/shared';
import { startServer, type RunningServer, type ServerOptions } from '../src/index';

export const ORIGIN = 'app://missionglass';
export const TOKEN = 't'.repeat(40);

export async function harness(options: Partial<ServerOptions> = {}) {
  const server: RunningServer = await startServer({
    databasePath: ':memory:',
    adminToken: TOKEN,
    port: 0,
    allowedOrigins: [ORIGIN],
    version: 'test',
    timers: false,
    ...options,
  });
  const request = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    fetch(server.endpoint + path, {
      method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const get = async <T>(path: string) => (await request('GET', path)).json() as Promise<T>;
  return {
    server,
    request,
    get,
    async project(settings?: UpdateProject) {
      const created = (await (
        await request('POST', '/api/projects', { name: 'Test Project' })
      ).json()) as {
        project: Project;
        key: string;
      };
      if (settings) await request('PATCH', `/api/projects/${created.project.id}`, settings);
      return { id: created.project.id, key: created.key };
    },
    send: (key: string, events: unknown[]) =>
      request('POST', '/v1/events', { events }, { Authorization: `Bearer ${key}` }),
  };
}

export const event = (
  projectId: string,
  input: Partial<MissionglassEvent> = {},
): MissionglassEvent => ({
  schemaVersion: '1.0',
  eventId: randomUUID(),
  eventType: 'agent.message.sent',
  occurredAt: new Date().toISOString(),
  projectId,
  missionId: 'm',
  agentId: 'a',
  receiverAgentId: 'b',
  payload: { message: 'hello' },
  ...input,
});
