import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { MissionglassEvent } from '@missionglass/event-protocol';
import {
  createAgentSchema,
  DEFAULT_SETTINGS,
  detailsOf,
  type AlertCandidate,
} from '@missionglass/shared';
import { SqliteRepository } from '../src/index';

let dir: string;
let path: string;
let repo: SqliteRepository;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'missionglass-'));
  path = join(dir, 'data', 'test.db');
  repo = new SqliteRepository(path);
  for (const id of ['p', 'q'])
    repo.createProject({
      id,
      name: id,
      description: '',
      isDemo: false,
      key: { hash: `h-${id}`, prefix: 'mgk_' },
      settings: DEFAULT_SETTINGS,
    });
});
afterEach(() => {
  repo.close();
  rmSync(dir, { recursive: true });
});

let n = 0;
const event = (input: Partial<MissionglassEvent> = {}): MissionglassEvent => ({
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

const details = createAgentSchema.parse({
  agentId: 'x',
  name: 'x',
  avatar: { kind: 'generated', style: 'orbit', color: 'teal', seed: 1 },
});
const identity = (agentId: string, name: string, projectId = 'p') =>
  repo.createAgent({ projectId, agentId, name, details: detailsOf(details), isSample: false });
const team = (changes: Partial<Parameters<typeof repo.createTeam>[0]> = {}) =>
  repo.createTeam(
    {
      name: 'Builders',
      department: '',
      description: '',
      responsibilities: [],
      missionTypes: [],
      color: 'teal',
      projectIds: [],
      members: [],
      ...changes,
    },
    false,
  );

it('keeps one identity per agent id in a project', () => {
  expect(identity('a', 'Ada')).toMatchObject({ projectId: 'p', agentId: 'a', name: 'Ada' });
  expect(identity('a', 'Other')).toBeNull();
  expect(identity('a', 'Ada in q', 'q')).toMatchObject({ projectId: 'q' });
  expect(repo.listAgents('p').map((a) => a.name)).toEqual(['Ada']);
  expect(repo.listAgents()).toHaveLength(2);
  expect(repo.updateAgent('p', 'a', { name: 'Ada L.' })).toMatchObject({ name: 'Ada L.' });
  expect(repo.updateAgent('p', 'missing', { name: 'x' })).toBeNull();
  expect(repo.deleteAgent('p', 'a')).toBe(true);
  expect(repo.getAgent('p', 'a')).toBeNull();
});

it('moves an identity to another agent id together with its team memberships', () => {
  identity('a', 'Ada');
  identity('b', 'Bo');
  const { id } = team({ members: [{ projectId: 'p', agentId: 'a' }] });
  expect(repo.updateAgent('p', 'a', { agentId: 'b' })).toBe('taken');
  expect(repo.updateAgent('p', 'a', { agentId: 'a2' })).toMatchObject({ agentId: 'a2' });
  expect(repo.getTeam(id)!.members).toEqual([{ projectId: 'p', agentId: 'a2' }]);
  expect(repo.listMembersOf('p', 'a2')).toEqual([id]);
});

it('names an agent in a mission after its identity', () => {
  repo.insertEvents([event({ eventType: 'agent.registered', payload: { agentName: 'Reported' } })]);
  expect(repo.listMissionAgents('p', 'm')[0]!.name).toBe('Reported');
  identity('a', 'Ada');
  expect(repo.listMissionAgents('p', 'm')[0]!.name).toBe('Ada');
});

it('lists every agent that was seen with the mission it was seen in last', () => {
  repo.insertEvents([
    event({ missionId: 'm1', eventType: 'mission.started', payload: { goal: 'g' } }),
    event({ missionId: 'm1', eventType: 'agent.registered', payload: { agentName: 'Ada' } }),
    event({ missionId: 'm2', eventType: 'mission.started', payload: { goal: 'g' } }),
    event({ missionId: 'm2', eventType: 'agent.completed' }),
    event({ missionId: 'm2', agentId: 'c', receiverAgentId: 'a' }),
  ]);
  const seen = repo.listSeenAgents('p');
  expect(seen.find((s) => s.agentId === 'a')).toMatchObject({
    reportedName: 'a',
    state: 'completed',
    missionId: 'm2',
    missionStatus: 'running',
    missionCount: 2,
  });
  // An agent that was only written to has been seen as well.
  expect(seen.map((s) => s.agentId).sort()).toEqual(['a', 'b', 'c']);
  expect(repo.listSeenAgents('q')).toEqual([]);
});

it('counts who wrote and handed work to whom over all missions', () => {
  repo.insertEvents([
    event({ missionId: 'm1' }),
    event({ missionId: 'm2' }),
    event({ missionId: 'm2', eventType: 'agent.handoff' }),
    event({ missionId: 'm2', agentId: 'b', receiverAgentId: 'a' }),
    event({
      missionId: 'm2',
      eventType: 'agent.message.received',
      agentId: 'b',
      receiverAgentId: 'a',
    }),
  ]);
  expect(repo.listCollaboration('p').sort((x, y) => x.from.localeCompare(y.from))).toMatchObject([
    { from: 'a', to: 'b', messages: 2, handoffs: 1, missions: 2 },
    { from: 'b', to: 'a', messages: 1, handoffs: 0, missions: 1 },
  ]);
});

it('keeps teams with their projects, members and assigned missions', () => {
  identity('a', 'Ada');
  repo.insertEvents([event()]);
  const created = team({ projectIds: ['p'], members: [{ projectId: 'p', agentId: 'a' }] });
  expect(created).toMatchObject({ name: 'Builders', projectIds: ['p'], isSample: false });
  expect(() => team({ members: [{ projectId: 'p', agentId: 'nobody' }] })).toThrow();
  expect(repo.listTeams()).toHaveLength(1);

  expect(repo.assignMission('p', 'm', created.id)).toBe(true);
  expect(repo.assignMission('p', 'missing', created.id)).toBe(false);
  expect(repo.getMission('p', 'm')!.teamId).toBe(created.id);
  expect(repo.getTeam(created.id)!.missions).toEqual([{ projectId: 'p', missionId: 'm' }]);

  const updated = repo.updateTeam(created.id, { name: 'Makers', members: [], color: 'violet' })!;
  expect(updated).toMatchObject({
    name: 'Makers',
    members: [],
    color: 'violet',
    projectIds: ['p'],
  });
  expect(repo.assignMission('p', 'm', null)).toBe(true);
  expect(repo.getMission('p', 'm')!.teamId).toBeNull();
});

it('removes identities, memberships and assignments with what they belong to', () => {
  identity('a', 'Ada');
  repo.insertEvents([event()]);
  const { id } = team({ projectIds: ['p'], members: [{ projectId: 'p', agentId: 'a' }] });
  repo.assignMission('p', 'm', id);
  repo.deleteAgent('p', 'a');
  expect(repo.getTeam(id)!.members).toEqual([]);
  repo.deleteProject('p');
  expect(repo.getTeam(id)).toMatchObject({ projectIds: [], missions: [] });
  expect(repo.listAgents()).toEqual([]);
  repo.deleteEverything();
  expect(repo.listTeams()).toEqual([]);
});

it('adds the new tables to a database that was made by the first version', () => {
  repo.close();
  const old = new DatabaseSync(path);
  old.exec(`DROP TABLE mission_teams; DROP TABLE team_members; DROP TABLE team_projects;
    DROP TABLE teams; DROP TABLE agent_identities; DROP INDEX events_by_agent;
    DROP INDEX events_by_receiver; PRAGMA user_version = 1;`);
  old.close();
  repo = new SqliteRepository(path);
  expect(identity('a', 'Ada')).toMatchObject({ name: 'Ada' });
  expect(repo.listProjects().map((p) => p.id)).toEqual(['p', 'q']);
});

it('neither counts nor lists the person who asked as an agent', () => {
  repo.insertEvents([
    event({ agentId: 'user', receiverAgentId: 'solo' }),
    event({ agentId: 'solo', receiverAgentId: 'user' }),
  ]);
  expect(repo.getMission('p', 'm')!.agentCount).toBe(1);
  expect(repo.listSeenAgents('p').map((a) => a.agentId)).toEqual(['solo']);
  expect(
    repo
      .listMissionAgents('p', 'm')
      .map((a) => a.id)
      .sort(),
  ).toEqual(['solo', 'user']);
});
