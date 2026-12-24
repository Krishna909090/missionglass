import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { LiveMessage, Project } from '@missionglass/shared';
import { SqliteRepository } from '@missionglass/storage';
import { event } from '../../server/test/helpers';
import { ServerLink, type LinkOptions } from '../src/link';
import { readRecord } from '../src/record';

let built: string;
let folder: string;
let links: ServerLink[];

beforeAll(async () => {
  built = mkdtempSync(join(tmpdir(), 'missionglass-backend-'));
  await esbuild.build({
    entryPoints: [join(import.meta.dirname, '../src/backend.ts')],
    outfile: join(built, 'backend.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
  });
});
afterAll(() => rmSync(built, { recursive: true, force: true }));

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'missionglass-link-'));
  links = [];
});
afterEach(async () => {
  const pid = readRecord(folder)?.pid;
  for (const link of links) link.dispose();
  if (pid) await ended(pid);
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const open = (options: Partial<LinkOptions> = {}) => {
  const link = new ServerLink({
    backend: join(built, 'backend.cjs'),
    logFile: null,
    dataFolder: folder,
    formerDatabasePath: null,
    port: 0,
    version: 'test',
    build: 1,
    idleMs: 400,
    demoSpeed: 1,
    retryMs: 100,
    ...options,
  });
  links.push(link);
  link.start();
  return link;
};
const wait = { timeout: 10_000, interval: 20 };
const ready = (link: ServerLink) =>
  vi.waitFor(() => {
    if (link.state.phase !== 'ready') throw new Error(link.state.phase);
    return link.state.endpoint;
  }, wait);
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const ended = (pid: number) => vi.waitFor(() => expect(alive(pid)).toBe(false), wait);
const createProject = async (link: ServerLink) => {
  const response = await link.request('POST', '/api/projects', { name: 'Shop' });
  return (await response.json()) as { project: Project; key: string };
};

test('windows that open together share one server, and it ends after the last one', async () => {
  const windows = [open(), open(), open()];
  const endpoints = await Promise.all(windows.map(ready));
  expect(new Set(endpoints).size).toBe(1);
  const { pid } = readRecord(folder)!;

  const heard: LiveMessage['type'][] = [];
  windows[2]!.onMessage((text) => heard.push((JSON.parse(text) as LiveMessage).type));
  await createProject(windows[0]!);
  await vi.waitFor(() => expect(heard).toContain('projects'), wait);

  // The first window may be the one that started the server. The others keep it all the same.
  windows[0]!.dispose();
  windows[1]!.dispose();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(windows[2]!.state).toEqual({ phase: 'ready', endpoint: endpoints[0] });
  expect(alive(pid)).toBe(true);

  windows[2]!.dispose();
  await ended(pid);
  expect(readRecord(folder)).toBeNull();
});

test('when the server dies, the windows start one again with the same data', async () => {
  const windows = [open(), open()];
  await Promise.all(windows.map(ready));
  await createProject(windows[0]!);
  const { pid } = readRecord(folder)!;
  process.kill(pid, 'SIGKILL');
  await ended(pid);
  await vi.waitFor(() => expect(readRecord(folder)?.pid).not.toBe(pid), wait);
  const endpoints = await Promise.all(windows.map(ready));
  expect(new Set(endpoints).size).toBe(1);
  const projects = await (await windows[1]!.request('GET', '/api/projects')).json();
  expect(projects).toMatchObject([{ name: 'Shop' }]);
});

test('a newer build replaces the server, and an older one joins it', async () => {
  const older = open({ build: 1 });
  await ready(older);
  const { pid } = readRecord(folder)!;
  const newer = open({ build: 2 });
  await ready(newer);
  await ended(pid);
  await ready(older);
  const record = readRecord(folder)!;
  expect(record.build).toBe(2);
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(readRecord(folder)).toEqual(record);
});

test('events that another process stores show up live', async () => {
  const link = open();
  await ready(link);
  const { project } = await createProject(link);
  // The server looks for changes once a second. Its own have to be behind it.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const heard: LiveMessage[] = [];
  link.onMessage((text) => heard.push(JSON.parse(text) as LiveMessage));

  // As the desktop app does when both are open.
  const other = new SqliteRepository(join(folder, 'missionglass.db'));
  const sent = event(project.id, { missionId: 'shared' });
  other.insertEvents([sent]);
  await vi.waitFor(() => {
    expect(heard).toContainEqual(
      expect.objectContaining({
        type: 'event',
        event: expect.objectContaining({ eventId: sent.eventId }) as unknown,
      }),
    );
    expect(heard.some((m) => m.type === 'mission' && m.mission.id === 'shared')).toBe(true);
  }, wait);
  expect(heard.some((m) => m.type === 'workforce')).toBe(false);
  other.audit('agent.updated', 'x');
  await vi.waitFor(() => expect(heard.some((m) => m.type === 'workforce')).toBe(true), wait);
  other.close();
});

test('the token is private and no web page may call the server', async () => {
  const link = open();
  const endpoint = await ready(link);
  const { token } = readRecord(folder)!;
  if (process.platform !== 'win32')
    expect(statSync(join(folder, 'vscode-server.json')).mode & 0o777).toBe(0o600);
  const call = (headers: Record<string, string>) =>
    fetch(`${endpoint}/api/projects`, { headers }).then((response) => response.status);
  expect(await call({ Authorization: `Bearer ${token}` })).toBe(200);
  expect(await call({})).toBe(401);
  for (const Origin of ['https://example.com', 'vscode-webview://abc'])
    expect(await call({ Authorization: `Bearer ${token}`, Origin })).toBe(403);
});

test('a server that cannot start says why', async () => {
  const other = new SqliteRepository(join(folder, 'missionglass.db'));
  other.close();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(folder, 'missionglass.db'));
  db.exec('PRAGMA user_version = 999');
  db.close();
  const link = open({ retryMs: 10 });
  await vi.waitFor(() => expect(link.state.phase).toBe('failed'), { timeout: 20_000 });
  expect(link.state).toMatchObject({ reason: expect.stringContaining('newer version') as unknown });
  expect(existsSync(join(folder, 'vscode-server.json'))).toBe(false);
}, 30_000);

test('a record that points to another computer is not used', async () => {
  const link = open();
  await ready(link);
  const path = join(folder, 'vscode-server.json');
  const text = readFileSync(path, 'utf8');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path, text.replace('127.0.0.1', 'example.com'));
  expect(readRecord(folder)).toBeNull();
  writeFileSync(path, text);
});
