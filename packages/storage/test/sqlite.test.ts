import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AgentRadarEvent } from '@agentradar/event-protocol';
import { DEFAULT_SETTINGS, type AlertCandidate } from '@agentradar/shared';
import { SqliteRepository } from '../src/index';

let dir: string;
let path: string;
let repo: SqliteRepository;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentradar-'));
  path = join(dir, 'data', 'test.db');
  repo = new SqliteRepository(path);
  for (const id of ['p', 'q'])
    repo.createProject({
      id,
      name: id,
      description: '',
      isDemo: false,
      key: { hash: `h-${id}`, prefix: 'ark_' },
      settings: DEFAULT_SETTINGS,
    });
});
afterEach(() => {
  repo.close();
  rmSync(dir, { recursive: true });
});

let n = 0;
const event = (input: Partial<AgentRadarEvent> = {}): AgentRadarEvent => ({
  schemaVersion: '1.0',
  eventId: `e${++n}`,
  eventType: 'agent.message.sent',
  occurredAt: new Date(1_700_000_000_000 + n * 1000).toISOString(),
  projectId: 'p',
  missionId: 'm',
  agentId: 'a',
  receiverAgentId: 'b',
  payload: { message: 'needle-content' },
  ...input,
});
const candidate = (evidence: string[]): AlertCandidate => ({
  rule: 'repeated_message',
  severity: 'warning',
  title: 't',
  explanation: 'e',
  suggestion: 's',
  agentId: 'a',
  evidence,
  dedupeKey: 'k',
  basis: 'rule',
});

it('stores each event id once per project', () => {
  const e = event();
  expect(repo.insertEvents([e, e])).toMatchObject({
    duplicates: 1,
    stored: [{ eventId: e.eventId }],
  });
  expect(repo.insertEvents([e])).toMatchObject({ duplicates: 1, stored: [] });
  expect(repo.insertEvents([{ ...e, projectId: 'q' }]).stored).toHaveLength(1);
});

it('survives a restart', () => {
  repo.insertEvents([event()]);
  repo.close();
  repo = new SqliteRepository(path);
  expect(repo.queryEvents({ projectId: 'p', limit: 10 })).toHaveLength(1);
  expect(repo.findProjectByKeyHash('h-p')?.id).toBe('p');
});

it('is readable only by the current user', () => {
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
});

it('ignores older status events that arrive late', () => {
  const done = event({ eventType: 'mission.completed', occurredAt: '2026-01-01T00:10:00Z' });
  const started = event({
    eventType: 'mission.started',
    occurredAt: '2026-01-01T00:00:00Z',
    payload: { goal: 'G' },
  });
  repo.insertEvents([done, started]);
  expect(repo.getMission('p', 'm')).toMatchObject({
    status: 'completed',
    goal: 'G',
    startedAt: '2026-01-01T00:00:00.000Z',
  });
});

it('filters and searches', () => {
  repo.insertEvents([
    event({ payload: { message: '100% Ready_now' } }),
    event({ agentId: 'c', receiverAgentId: 'd', payload: { message: 'other' } }),
    event({ eventType: 'agent.started', receiverAgentId: undefined, payload: undefined }),
  ]);
  const find = (q: object) => repo.queryEvents({ projectId: 'p', limit: 10, ...q }).length;
  expect(find({ text: '100% READY_' })).toBe(1);
  expect(find({ text: '%' })).toBe(1);
  expect(find({ agentId: 'd' })).toBe(1);
  expect(find({ types: ['agent.started'] })).toBe(1);
  expect(repo.queryEvents({ projectId: 'p', limit: 1, take: 'latest' })[0]!.eventType).toBe(
    'agent.started',
  );
});

it('updates, dismisses and re-raises alerts without duplicates', () => {
  repo.insertEvents([event()]);
  const first = repo.recordAlert('p', 'm', candidate(['1']), 0)!;
  expect(repo.recordAlert('p', 'm', candidate(['1']), 0)).toBeNull();
  expect(repo.recordAlert('p', 'm', candidate(['1', '2']), 0)!.id).toBe(first.id);
  repo.updateAlert(first.id, { status: 'dismissed', note: 'fine' });
  expect(repo.recordAlert('p', 'm', candidate(['2', '3']), 60)).toBeNull();
  expect(repo.recordAlert('p', 'm', candidate(['2', '3']), 0)!.id).not.toBe(first.id);
  expect(repo.listAlerts('p')).toHaveLength(2);
});

it('applies retention per project', () => {
  repo.updateProject('q', { settings: { ...DEFAULT_SETTINGS, retentionDays: null } });
  repo.insertEvents([event(), event({ projectId: 'q' })]);
  expect(repo.purgeExpired(new Date())).toEqual([]);
  expect(repo.purgeExpired(new Date(Date.now() + 31 * 86_400_000))).toEqual(['p']);
  expect(repo.listMissions('p')).toEqual([]);
  expect(repo.listMissions('q')).toHaveLength(1);
});

it('leaves no trace of deleted content in the files', () => {
  const onDisk = () =>
    ['', '-wal'].some((suffix) => {
      try {
        return readFileSync(path + suffix).includes('needle-content');
      } catch {
        return false;
      }
    });
  repo.insertEvents([event(), event({ projectId: 'q' })]);
  repo.recordAlert('p', 'm', candidate(['1']), 0);
  expect(onDisk()).toBe(true);
  repo.deleteProject('p');
  expect(repo.queryEvents({ projectId: 'p', limit: 10 })).toEqual([]);
  expect(repo.listAlerts('p')).toEqual([]);
  expect(onDisk()).toBe(true);
  repo.deleteProject('q');
  expect(onDisk()).toBe(false);
});
