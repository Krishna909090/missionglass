import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AgentIdentity,
  AgentListing,
  AgentProfile,
  Alert,
  AuditEntry,
  CollaborationPair,
  MissionSummary,
  Team,
} from '@missionglass/shared';
import { event, harness } from './helpers';

let h: Awaited<ReturnType<typeof harness>>;
beforeEach(async () => {
  h = await harness({ demoSpeed: 500 });
});
afterEach(() => h.server.close());

const avatar = { kind: 'generated', style: 'orbit', color: 'teal', seed: 1 };
const nova = { agentId: 'nova', name: 'Nova', avatar, role: 'Backend Developer' };
const json = async <T>(response: Response) => (await response.json()) as T;
const create = (projectId: string, body: unknown) =>
  h.request('POST', `/api/projects/${projectId}/agents`, body);
/** The smallest valid PNG, as an uploaded picture. */
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('agent identities', () => {
  it('creates, reads, updates and deletes an identity', async () => {
    const { id } = await h.project();
    const created = await create(id, { ...nova, allowedTools: ['search', 'search'] });
    expect(created.status).toBe(201);
    expect(await json<AgentIdentity>(created)).toMatchObject({
      projectId: id,
      agentId: 'nova',
      name: 'Nova',
      role: 'Backend Developer',
      allowedTools: ['search'],
      personality: [],
      isSample: false,
    });
    expect((await create(id, nova)).status).toBe(409);

    const updated = await h.request('PATCH', `/api/projects/${id}/agents/nova`, {
      role: 'Lead Developer',
      restrictions: ['Does not deploy'],
    });
    expect(await json<AgentIdentity>(updated)).toMatchObject({
      name: 'Nova',
      role: 'Lead Developer',
      restrictions: ['Does not deploy'],
      allowedTools: ['search'],
    });

    const listed = await h.get<AgentListing[]>(`/api/agents?projectId=${id}`);
    expect(listed).toMatchObject([{ agentId: 'nova', identity: { name: 'Nova' }, seen: null }]);

    expect((await h.request('DELETE', `/api/projects/${id}/agents/nova`)).status).toBe(204);
    expect((await h.request('DELETE', `/api/projects/${id}/agents/nova`)).status).toBe(404);
    expect(await h.get(`/api/agents?projectId=${id}`)).toEqual([]);
    const audit = await h.get<AuditEntry[]>('/api/audit');
    expect(audit.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['agent.created', 'agent.updated', 'agent.deleted']),
    );
  });

  it.each([
    ['no name', { ...nova, name: '  ' }],
    ['an id with a space', { ...nova, agentId: 'no va' }],
    ['an unknown field', { ...nova, systemPrompt: 'x' }],
    ['a name that is too long', { ...nova, name: 'n'.repeat(81) }],
    ['too many traits', { ...nova, personality: Array.from({ length: 13 }, (_, i) => `t${i}`) }],
    ['an unknown avatar colour', { ...nova, avatar: { ...avatar, color: 'pink' } }],
    [
      'an avatar that is a script',
      { ...nova, avatar: { kind: 'image', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' } },
    ],
    [
      'a picture that is not what it claims',
      { ...nova, avatar: { kind: 'image', dataUrl: PNG.replace('image/png', 'image/jpeg') } },
    ],
    [
      'a picture that is too large',
      {
        ...nova,
        avatar: {
          kind: 'image',
          dataUrl: `data:image/png;base64,iVBORw0KGgo${'A'.repeat(200_000)}`,
        },
      },
    ],
  ])('rejects %s', async (_name, body) => {
    const { id } = await h.project();
    const response = await create(id, body);
    expect(response.status).toBe(400);
    // The answer names the field and never repeats what was sent.
    expect(JSON.stringify(await response.json())).not.toContain('AAAA');
  });

  it('accepts an uploaded picture and returns it unchanged', async () => {
    const { id } = await h.project();
    const created = await create(id, { ...nova, avatar: { kind: 'image', dataUrl: PNG } });
    expect(await json<AgentIdentity>(created)).toMatchObject({
      avatar: { kind: 'image', dataUrl: PNG },
    });
  });

  it('moves an identity to another agent id, unless that id is taken', async () => {
    const { id } = await h.project();
    await create(id, nova);
    await create(id, { ...nova, agentId: 'alex', name: 'Alex' });
    const taken = await h.request('PATCH', `/api/projects/${id}/agents/nova`, { agentId: 'alex' });
    expect(taken.status).toBe(409);
    const moved = await h.request('PATCH', `/api/projects/${id}/agents/nova`, {
      agentId: 'nova-2',
    });
    expect(await json<AgentIdentity>(moved)).toMatchObject({ agentId: 'nova-2', name: 'Nova' });
  });

  it('keeps what a person declared apart from what the events report', async () => {
    const { id, key } = await h.project();
    await create(id, { ...nova, agentId: 'a', model: 'declared-model', allowedTools: ['search'] });
    await h.send(key, [
      event(id, {
        eventType: 'mission.started',
        agentId: undefined,
        receiverAgentId: undefined,
        payload: { goal: 'G' },
      }),
      event(id, {
        eventType: 'agent.registered',
        receiverAgentId: undefined,
        model: 'reported-model',
        payload: { agentName: 'Reported name', role: 'Reported role' },
      }),
      event(id, {
        eventType: 'agent.tool.called',
        receiverAgentId: undefined,
        payload: { toolName: 'deploy', toolCallId: 'c1' },
      }),
      event(id),
      event(id, { agentId: 'b', receiverAgentId: 'a' }),
    ]);
    const profile = await h.get<AgentProfile>(`/api/projects/${id}/agents/a`);
    expect(profile.identity).toMatchObject({
      name: 'Nova',
      model: 'declared-model',
      allowedTools: ['search'],
    });
    expect(profile.seen).toMatchObject({
      reportedName: 'Reported name',
      missionId: 'm',
      missionCount: 1,
    });
    expect(profile.history).toMatchObject({
      reported: { name: 'Reported name', role: 'Reported role', model: 'reported-model' },
      activeTool: 'deploy',
      totals: { sent: 1, received: 1, toolCalls: 1, inputTokens: null, costUsd: null },
      tools: [{ name: 'deploy', calls: 1 }],
      peers: [{ agentId: 'b', sent: 1, received: 1, answers: 1 }],
    });
    expect(profile.historyComplete).toBe(true);

    // An agent that was only seen has a profile too, and one that never existed has none.
    const seenOnly = await h.get<AgentProfile>(`/api/projects/${id}/agents/b`);
    expect(seenOnly).toMatchObject({ identity: null, seen: { agentId: 'b' } });
    expect((await h.request('GET', `/api/projects/${id}/agents/nobody`)).status).toBe(404);
    expect((await h.request('GET', `/api/projects/missing/agents/a`)).status).toBe(404);

    const pairs = await h.get<CollaborationPair[]>(`/api/projects/${id}/collaboration`);
    expect(pairs).toHaveLength(2);
  });

  it('uses the name of an identity in new alerts', async () => {
    const { id, key } = await h.project();
    await create(id, { ...nova, agentId: 'a' });
    await h.send(
      key,
      [1, 2, 3].map(() => event(id, { payload: { message: 'Again' } })),
    );
    h.server.core.runChecks();
    const [alert] = await h.get<Alert[]>('/api/alerts');
    expect(alert!.title).toBe('Nova keeps sending b the same message');
  });

  it('needs the admin token, like every other part of the UI API', async () => {
    const { id, key } = await h.project();
    const withKey = { Authorization: `Bearer ${key}` };
    expect((await h.request('GET', '/api/agents', undefined, withKey)).status).toBe(401);
    expect((await h.request('POST', `/api/projects/${id}/agents`, nova, withKey)).status).toBe(401);
    expect((await h.request('GET', '/api/teams', undefined, { Authorization: '' })).status).toBe(
      401,
    );
  });
});

describe('teams', () => {
  it('creates a team, changes its members and deletes it', async () => {
    const { id } = await h.project();
    await create(id, nova);
    const created = await json<Team>(
      await h.request('POST', '/api/teams', {
        name: 'Software Development',
        responsibilities: ['Ship features'],
        members: [{ projectId: id, agentId: 'nova' }],
      }),
    );
    // The project of a member is one of the projects of its team.
    expect(created).toMatchObject({
      name: 'Software Development',
      projectIds: [id],
      color: 'teal',
    });
    expect(await h.get<AgentListing[]>('/api/agents')).toMatchObject([{ teamIds: [created.id] }]);

    const notAnIdentity = await h.request('PATCH', `/api/teams/${created.id}`, {
      members: [{ projectId: id, agentId: 'ghost' }],
    });
    expect(notAnIdentity.status).toBe(400);
    const orphaned = await h.request('PATCH', `/api/teams/${created.id}`, { projectIds: [] });
    expect(orphaned.status).toBe(400);
    const emptied = await json<Team>(
      await h.request('PATCH', `/api/teams/${created.id}`, {
        members: [],
        department: 'Engineering',
      }),
    );
    expect(emptied).toMatchObject({ members: [], department: 'Engineering', projectIds: [id] });

    expect((await h.request('POST', '/api/teams', { name: '' })).status).toBe(400);
    expect(
      (await h.request('POST', '/api/teams', { name: 'T', projectIds: ['missing'] })).status,
    ).toBe(400);
    expect((await h.request('DELETE', `/api/teams/${created.id}`)).status).toBe(204);
    expect((await h.request('PATCH', `/api/teams/${created.id}`, { name: 'x' })).status).toBe(404);
    expect(await h.get('/api/teams')).toEqual([]);
  });

  it('labels a recorded mission with a team and takes the label away again', async () => {
    const { id, key } = await h.project();
    await h.send(key, [event(id)]);
    const team = await json<Team>(await h.request('POST', '/api/teams', { name: 'Reviewers' }));
    const assigned = await h.request('PATCH', `/api/projects/${id}/missions/m`, {
      teamId: team.id,
    });
    expect(await json<MissionSummary>(assigned)).toMatchObject({ id: 'm', teamId: team.id });
    expect((await h.get<Team[]>('/api/teams'))[0]).toMatchObject({
      projectIds: [id],
      missions: [{ projectId: id, missionId: 'm' }],
    });
    expect(
      (await h.request('PATCH', `/api/projects/${id}/missions/m`, { teamId: 'nope' })).status,
    ).toBe(400);
    expect(
      (await h.request('PATCH', `/api/projects/${id}/missions/zzz`, { teamId: team.id })).status,
    ).toBe(404);
    const cleared = await h.request('PATCH', `/api/projects/${id}/missions/m`, { teamId: null });
    expect(await json<MissionSummary>(cleared)).toMatchObject({ teamId: null });
  });
});

it('gives the demo sample identities and a sample team, and removes them with it', async () => {
  const real = await h.project();
  await create(real.id, nova);
  const { projectId } = await json<{ projectId: string }>(await h.request('POST', '/api/demo'));
  const samples = await h.get<AgentListing[]>(`/api/agents?projectId=${projectId}`);
  expect(samples.map((s) => s.identity?.name).sort()).toEqual([
    'Alex',
    'Athena',
    'Nova',
    'Sherlock',
  ]);
  expect(samples.every((s) => s.identity?.isSample)).toBe(true);
  const teams = await h.get<Team[]>('/api/teams');
  expect(teams).toMatchObject([
    { name: 'Software Development', isSample: true, projectIds: [projectId] },
  ]);
  expect(teams[0]!.members).toHaveLength(4);

  // Playing it again does not pile up samples, and deleting it leaves real identities alone.
  await h.request('POST', '/api/demo');
  expect(await h.get<Team[]>('/api/teams')).toHaveLength(1);
  await h.request('DELETE', `/api/projects/${projectId}`);
  const left = await h.get<AgentListing[]>('/api/agents');
  expect(left.map((l) => l.identity?.name)).toEqual(['Nova']);
  expect(await h.get('/api/teams')).toEqual([]);
});
