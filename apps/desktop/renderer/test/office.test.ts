import { afterEach, describe, expect, it } from 'vitest';
import type { AgentState } from '@missionglass/event-protocol/core';
import type { AgentIdentity, Alert, MissionSummary, SeenAgent } from '@missionglass/shared';
import { recentActivity } from '../src/office/activity';
import {
  currentMissions,
  lastRequest,
  matches,
  missionsToFollow,
  MOST_FEEDS,
  needsAttention,
  onDuty,
  partnersOf,
  reportMission,
  reportRooms,
  silentMissions,
  stateSpans,
  toolRuns,
} from '../src/office/crew';
import { cuesFrom } from '../src/office/cues';
import { assignRoom, ROOMS, type RoomId } from '../src/office/departments';
import {
  breakSpots,
  chairOf,
  chooseRooms,
  commandSeat,
  CORRIDOR,
  desksNeeded,
  isDepartment,
  planFloor,
  seat,
  tableSpots,
  visitorOf,
  walkBetween,
  walkHome,
  walkTo,
  wayFrom,
  type Floor,
  type Point,
  type Seating,
} from '../src/office/floor';
import { isActive, lookOf, moodOf, moodOfMission, type Look } from '../src/office/look';
import { spread, spreadOn, type Shift, type TagBox } from '../src/office/spread';
import { useOffice } from '../src/office/store';
import { suitOf } from '../src/office/suits';
import { at, crew, event, feedOf, from, listing, mission, START } from './office-events';

describe('departments', () => {
  const room = (role: string, name = 'x') =>
    assignRoom({ department: '', roles: [role], names: [name] }).room;
  it('follow from the role', () => {
    expect(room('Backend Developer')).toBe('development');
    expect(room('System Architect')).toBe('architecture');
    expect(room('Code Reviewer')).toBe('testing');
    expect(room('Security Engineer')).toBe('security');
    expect(room('DevOps Engineer')).toBe('operations');
    expect(room('Project Manager')).toBe('management');
  });
  it('follow from the name when there is no role', () => {
    expect(room('', 'qa_agent')).toBe('testing');
    expect(room('', 'TestRunner')).toBe('testing');
    expect(assignRoom({ department: '', roles: [null, undefined], names: ['planner'] })).toEqual({
      room: 'management',
      basis: 'name',
    });
  });
  it('take what a person wrote before any guess', () => {
    const written = (department: string) =>
      assignRoom({ department, roles: ['Backend Developer'], names: ['dev'] });
    expect(written('Security')).toEqual({ room: 'security', basis: 'profile' });
    // A department that this office does not have is no reason to put somebody elsewhere.
    expect(written('Marketing')).toEqual({ room: 'open', basis: 'profile' });
  });
  it('leave an agent at an open desk when nothing is known', () =>
    expect(assignRoom({ department: '', roles: [], names: ['Alex'] })).toEqual({
      room: 'open',
      basis: 'none',
    }));
});

describe('looks', () => {
  const look = (state: AgentState | null, more = {}) =>
    lookOf({ state, missionStatus: 'running', tool: null, quiet: false, ...more });
  it('show the state that the agent reported', () => {
    expect(look('starting')).toBe('starting');
    expect(look('working')).toBe('working');
    expect(look('thinking')).toBe('thinking');
    expect(look('communicating')).toBe('talking');
    expect(look('waiting')).toBe('waiting');
    expect(look('idle')).toBe('resting');
    expect(look('paused')).toBe('blocked');
    expect(look('failed')).toBe('failed');
    expect(look('completed')).toBe('done');
    expect(look('unknown')).toBe('unknown');
  });
  it('show a tool only while its call is open', () => {
    expect(look('working', { tool: 'run_tests' })).toBe('tool');
    expect(look('waiting', { tool: 'run_tests' })).toBe('waiting');
  });
  it('never show work without a running mission or without a sign of life', () => {
    const states: AgentState[] = ['starting', 'working', 'thinking', 'communicating'];
    for (const state of states) {
      for (const missionStatus of ['completed', 'failed', 'stopped', null])
        expect(isActive(look(state, { missionStatus, tool: 't' }))).toBe(false);
      expect(look(state, { quiet: true, tool: 't' })).toBe('quiet');
    }
    expect(isActive(look(null))).toBe(false);
    expect(look(null)).toBe('absent');
  });
  it('keep an ending that the agent reported, whatever becomes of its mission', () => {
    expect(look('failed', { missionStatus: 'completed' })).toBe('failed');
    expect(look('completed', { quiet: true })).toBe('done');
    // Whoever is paused waits for a person and is expected to be silent.
    expect(look('paused', { quiet: true })).toBe('blocked');
  });
  it('light a room only for what happens in it', () => {
    expect(moodOf([])).toBe('off');
    expect(moodOf(['absent', 'resting', 'quiet', 'stopped'])).toBe('off');
    expect(moodOf(['resting', 'tool'])).toBe('active');
    expect(moodOf(['working', 'failed'])).toBe('alarm');
    expect(moodOf(['done', 'resting'])).toBe('done');
    // Somebody is still waiting, so the room is not finished.
    expect(moodOf(['done', 'waiting'])).toBe('off');
    expect(moodOfMission('running')).toBe('active');
    expect(moodOfMission('stopped')).toBe('off');
    expect(moodOfMission(null)).toBe('off');
  });
});

describe('crew', () => {
  const seen = (more: Partial<SeenAgent> = {}): SeenAgent => ({
    projectId: 'p',
    agentId: 'dev',
    reportedName: 'Dev',
    state: 'working',
    lastEventAt: at(1),
    missionId: 'm',
    missionName: 'Release',
    missionStatus: 'running',
    missionCount: 1,
    ...more,
  });

  it('shows an agent from its first event, before the list of agents knows it', () => {
    const feeds = {
      m: feedOf(
        event(
          1,
          from('dev', 'agent.registered', { payload: { agentName: 'Nova', role: 'Coder' } }),
        ),
        event(2, from('dev', 'agent.tool.called', { payload: { toolName: 'write_file' } })),
      ),
    };
    expect(crew({ feeds })).toMatchObject([
      { id: 'dev', name: 'Nova', look: 'tool', tool: 'write_file', activity: 'Running write_file' },
    ]);
    expect(crew({ feeds })[0]!.assignment.room).toBe('development');
  });
  it('shows several agents, each with its own state', () => {
    const feeds = {
      m: feedOf(
        event(1, from('a', 'agent.started')),
        event(2, from('b', 'agent.status.changed', { payload: { status: 'thinking' } })),
        event(3, from('c', 'agent.failed')),
        event(4, from('d', 'agent.completed')),
      ),
    };
    expect(crew({ feeds }).map((m) => [m.id, m.look])).toEqual([
      ['a', 'working'],
      ['b', 'thinking'],
      ['c', 'failed'],
      ['d', 'done'],
    ]);
  });
  it('no longer shows an agent that was removed', () => {
    const agents = [listing('a', { seen: seen() }), listing('b', { seen: seen() })];
    expect(crew({ agents })).toHaveLength(2);
    expect(crew({ agents: agents.slice(1) }).map((m) => m.id)).toEqual(['b']);
  });
  it('makes nothing up about an agent that has never sent an event', () => {
    const [member] = crew({ agents: [listing('ghost')], missions: [] });
    expect(member).toMatchObject({
      name: 'ghost',
      role: null,
      look: 'absent',
      state: null,
      missionId: null,
      goal: null,
      framework: null,
      model: null,
      tool: null,
      lastEventAt: null,
      alerts: [],
    });
  });
  it('trusts the events more than the list, unless the list is newer', () => {
    const feeds = { m: feedOf(event(5, from('dev', 'agent.completed'))) };
    const older = [listing('dev', { seen: seen({ lastEventAt: at(2) }) })];
    expect(crew({ agents: older, feeds })[0]!.look).toBe('done');
    const missions = [mission(), mission({ id: 'next' })];
    const newer = [listing('dev', { seen: seen({ lastEventAt: at(9), missionId: 'next' }) })];
    expect(crew({ agents: newer, feeds, missions })[0]).toMatchObject({
      missionId: 'next',
      look: 'working',
    });
  });
  it('takes no harm from events that come twice or in the wrong order', () => {
    const events = [
      event(1, from('dev', 'agent.started')),
      event(2, from('dev', 'agent.tool.called', { payload: { toolName: 't', toolCallId: '1' } })),
      event(
        3,
        from('dev', 'agent.tool.completed', { payload: { toolName: 't', toolCallId: '1' } }),
      ),
      event(4, from('dev', 'agent.completed')),
    ];
    const looks = (order: number[]) =>
      crew({ feeds: { m: feedOf(...order.map((i) => events[i]!)) } }).map((m) => m.look);
    expect(looks([0, 1, 2, 3])).toEqual(['done']);
    expect(looks([3, 0, 2, 1])).toEqual(['done']);
    expect(looks([0, 1, 1, 2, 3, 3])).toEqual(['done']);
  });
  it('shows no signal once a running mission is silent for as long as the project allows', () => {
    const missions = [
      mission({ lastEventAt: at(0) }),
      mission({ id: 'fresh', lastEventAt: at(100) }),
      mission({ id: 'over', status: 'completed', lastEventAt: at(0) }),
    ];
    const silent = silentMissions(missions, START + 120_000, 60);
    expect(silent).toEqual(['m']);
    const feeds = { m: feedOf(event(0, from('dev', 'agent.started'))) };
    expect(crew({ missions, feeds, silent: new Set(silent) })[0]!.look).toBe('quiet');
    expect(crew({ missions, feeds })[0]!.look).toBe('working');
  });
  it('finds agents by what they are and by how they are doing', () => {
    const feeds = {
      m: feedOf(
        event(1, from('a', 'agent.registered', { payload: { agentName: 'Ada', role: 'Tester' } })),
        event(2, from('a', 'agent.started')),
        event(3, from('b', 'agent.failed')),
        event(4, from('c', 'agent.status.changed', { payload: { status: 'idle' } })),
      ),
    };
    const find = (filter: object) =>
      crew({ feeds })
        .filter((m) => matches(m, { presence: 'all', room: 'all', text: '', ...filter }))
        .map((m) => m.id);
    expect(find({})).toEqual(['a', 'b', 'c']);
    expect(find({ presence: 'active' })).toEqual(['a']);
    expect(find({ presence: 'idle' })).toEqual(['c']);
    expect(find({ presence: 'attention' })).toEqual(['b']);
    expect(find({ room: 'testing' })).toEqual(['a']);
    expect(find({ text: ' TESTING ' })).toEqual(['a']);
    expect(find({ text: 'nobody' })).toEqual([]);
  });
  it('counts an open alert of this mission only', () => {
    const alert = (more: Partial<Alert>) =>
      ({
        id: 'x',
        projectId: 'p',
        missionId: 'm',
        agentId: 'dev',
        status: 'open',
        ...more,
      }) as Alert;
    const feeds = { m: feedOf(event(1, from('dev', 'agent.started'))) };
    const attention = (alerts: Alert[]) => needsAttention(crew({ feeds, alerts })[0]!);
    expect(attention([alert({})])).toBe(true);
    expect(attention([alert({ status: 'acknowledged' as Alert['status'] })])).toBe(false);
    expect(attention([alert({ missionId: 'other' })])).toBe(false);
  });
  it('dresses an agent for its department, and in its own colour when it has none', () => {
    const [member] = crew({ agents: [listing('alex')] });
    const own = suitOf(member!);
    expect(own).toMatchObject({ role: 'open', main: own.glow });
    const identity = { name: 'Alex', department: 'Security' } as AgentIdentity;
    expect(suitOf(crew({ agents: [listing('alex', { identity })] })[0]!).role).toBe('security');
  });
});

describe('missions', () => {
  it('are followed while they run, and otherwise only the newest', () => {
    const over = (id: string, seconds: number) =>
      mission({ id, status: 'completed', lastEventAt: at(seconds) });
    const current = (...missions: MissionSummary[]) =>
      currentMissions(missions, START + 600_000).map((m) => m.id);
    expect(current(over('a', 1), over('b', 2))).toEqual(['b']);
    expect(current(over('a', 3), mission({ id: 'now' }))).toEqual(['now']);
    // The agents of a mission that has just ended do not leave at its last word.
    expect(current(over('a', 550), mission({ id: 'now' }))).toEqual(['now', 'a']);
    expect(current()).toEqual([]);
    expect(missionsToFollow(['b'], [], 'a')).toEqual(['b', 'a']);
    expect(missionsToFollow(['b'], ['c', 'b', 'c'], 'b')).toEqual(['b', 'c']);
    const many = Array.from({ length: 20 }, (_, i) => mission({ id: `${i}`, lastEventAt: at(i) }));
    expect(current(...many)).toHaveLength(20);
    expect(missionsToFollow(current(...many), ['old'], null)).toHaveLength(MOST_FEEDS);
  });
  it('are over when they have said nothing for an hour, unless there is no newer one', () => {
    const crashed = mission({ id: 'crashed', lastEventAt: at(0) });
    const later = START + 61 * 60_000;
    const fresh = mission({ id: 'fresh', lastEventAt: at(3600) });
    expect(currentMissions([crashed, fresh], later).map((m) => m.id)).toEqual(['fresh']);
    expect(currentMissions([crashed], later).map((m) => m.id)).toEqual(['crashed']);
    expect(currentMissions([crashed, fresh], START + 3600_000 - 1)).toHaveLength(2);
  });
  it('decide who is in the office', () => {
    const seen = (missionId: string, seconds: number) =>
      ({ missionId, lastEventAt: at(seconds), state: 'completed' }) as SeenAgent;
    const everyone = crew({
      missions: [mission({ id: 'now' }), mission({ id: 'old', status: 'completed' })],
      agents: [
        listing('new', { seen: seen('now', 0) }),
        listing('gone', { seen: seen('old', 0) }),
        listing('both', { seen: seen('old', 0) }),
        listing('profile'),
      ],
    });
    const feeds = { now: feedOf(event(0, from('both', 'agent.started'))) };
    const here = (current: string[]) => onDuty(everyone, current, feeds).map((m) => m.id);
    expect(here(['now'])).toEqual(['both', 'new']);
    // Before the first mission there are only profiles, and they show what the office will be.
    expect(here([])).toHaveLength(4);
  });
  const feed = feedOf(
    event(0, { agentId: undefined, eventType: 'mission.started', payload: { goal: 'Ship it' } }),
    event(1, from('a', 'agent.message.sent', { receiverAgentId: 'b', payload: { message: 'Q' } })),
    event(2, from('b', 'agent.tool.called', { payload: { toolName: 'grep' } })),
    event(3, from('b', 'agent.tool.completed', { payload: { toolName: 'grep' } })),
    event(4, from('b', 'agent.tool.called', { payload: { toolName: 'test', toolCallId: '7' } })),
    event(
      5,
      from('b', 'agent.tool.completed', {
        payload: { toolName: 'test', toolCallId: '7', error: { code: 'E', message: 'red' } },
      }),
    ),
    event(6, from('b', 'agent.handoff', { receiverAgentId: 'c' })),
    event(7, from('a', 'agent.completed')),
  );
  const members = crew({ feeds: { m: feed } });

  it('are reported in figures that were counted', () => {
    const report = (more = {}) =>
      reportMission({
        id: 'm',
        title: 'Release',
        status: 'running',
        view: feed.view,
        running: 1,
        members,
        ...more,
      });
    expect(report()).toMatchObject({
      status: 'Mission running',
      mood: 'active',
      figures: '1 of 3 finished  ·  2 tool calls  ·  1 failed',
      note: '',
    });
    expect(report().looks).toHaveLength(3);
    expect(report({ running: 3 }).status).toBe('Newest of 3 running missions');
    expect(report({ status: 'failed' })).toMatchObject({ status: 'Mission failed', mood: 'alarm' });
    const paused = crew({
      feeds: { m: feedOf(event(1, from('a', 'agent.paused'))) },
    });
    expect(report({ members: paused }).note).toBe('1 agent waiting for you');
    const none = { id: undefined, title: undefined, status: null, view: null, members: [] };
    expect(report({ ...none, running: 0 })).toEqual({
      title: 'No mission yet',
      status: 'Ready',
      mood: 'off',
      looks: [],
      figures: '',
      note: '',
    });
  });
  it('fill the display of each department with its own figures', () => {
    const reports = reportRooms(members, { m: feed });
    expect(reports.map((r) => r.room)).toEqual(ROOMS.map((r) => r.id));
    expect(reports.find((r) => r.room === 'open')).toMatchObject({
      agents: 3,
      calls: 2,
      failures: 1,
    });
    expect(reports.find((r) => r.room === 'security')).toMatchObject({ agents: 0, mood: 'off' });
  });
  it('say who worked with whom, and who asked for what', () => {
    expect(partnersOf(feed, 'b').sort()).toEqual(['a', 'c']);
    expect(partnersOf(undefined, 'b')).toEqual([]);
    expect(lastRequest(feed, 'b')?.payload?.message).toBe('Q');
    expect(lastRequest(feed, 'a')).toBeUndefined();
  });
  it('pair each tool call with its result', () => {
    const runs = toolRuns(feed.events, 'b');
    expect(runs.map((r) => [r.name, r.call?.seq, r.result?.seq])).toEqual([
      ['grep', 2, 3],
      ['test', 4, 5],
    ]);
    const half = [
      event(1, from('b', 'agent.tool.completed', { payload: { toolName: 'old' } })),
      event(2, from('b', 'agent.tool.called', { payload: { toolName: 'new' } })),
    ];
    expect(toolRuns(half, 'b').map((r) => [r.name, r.call === null, r.result === null])).toEqual([
      ['old', true, false],
      ['new', false, true],
    ]);
  });
  it('divide the time of an agent by the states that it reported', () => {
    const spans = stateSpans(
      [
        event(0, from('a', 'agent.started')),
        event(1, from('b', 'agent.failed')),
        event(2, from('a', 'agent.tool.called')),
        event(3, from('a', 'agent.status.changed', { payload: { status: 'thinking' } })),
      ],
      'a',
      START + 5000,
    );
    expect(spans.map((s) => [s.state, s.from - START, s.to - START])).toEqual([
      ['working', 0, 3000],
      ['thinking', 3000, 5000],
    ]);
    expect(stateSpans([], 'a', START)).toEqual([]);
  });
  it('list what happened, newest first, without what nobody asked for', () => {
    const items = recentActivity({ m: feed }, [], (id) => id.toUpperCase());
    expect(items.map((i) => i.id)).toEqual(['e7', 'e6', 'e5', 'e4', 'e2', 'e1', 'e0']);
    expect(items.find((i) => i.id === 'e5')).toMatchObject({ tone: 'error', agentId: 'b' });
    expect(items.every((i) => i.eventId && i.missionId === 'm')).toBe(true);
  });
});

describe('cues', () => {
  const sent = event(1, from('a', 'agent.message.sent', { receiverAgentId: 'b' }));
  const handed = event(2, from('a', 'agent.handoff', { receiverAgentId: 'b' }));
  const now = START + 2500;
  it('come from messages and handoffs that have just been sent', () => {
    expect(cuesFrom([], [sent], now)).toEqual([{ id: 'e1', kind: 'message', from: 'a', to: 'b' }]);
    expect(cuesFrom([sent], [sent, handed], now).map((c) => c.kind)).toEqual(['handoff']);
  });
  it('do not come from old events, repeated ones, or ones without a receiver', () => {
    expect(cuesFrom([sent], [sent], now)).toEqual([]);
    expect(cuesFrom([], [sent], START + 3_600_000)).toEqual([]);
    expect(cuesFrom([], [event(1, from('a', 'agent.message.sent'))], now)).toEqual([]);
    expect(
      cuesFrom([], [event(1, from('a', 'agent.message.sent', { receiverAgentId: 'a' }))], now),
    ).toEqual([]);
  });
  it('come once from a message that arrives late and in the middle', () =>
    expect(cuesFrom([handed], [sent, handed], now).map((c) => c.id)).toEqual(['e1']));
});

describe('store', () => {
  const office = useOffice.getState;
  const cue = (i: number) => ({ id: `${i}`, kind: 'message' as const, from: 'a', to: 'b' });
  afterEach(() => useOffice.setState(useOffice.getInitialState(), true));

  it('forgets what it read when the page closes, and keeps how the person looks at it', () => {
    office().open('p');
    office().set({ view: 'list', selected: 'a' });
    office().publish('m', feedOf(event(1)), [cue(1)]);
    office().close();
    expect(office()).toMatchObject({ feeds: {}, cues: [], view: 'list', selected: 'a' });
    office().open('p');
    expect(office().selected).toBe('a');
    office().open('other');
    expect(office()).toMatchObject({ selected: null, view: 'list', presence: 'all' });
  });
  it('does not grow with the number of messages', () => {
    for (let i = 0; i < 100; i++) office().publish('m', feedOf(), [cue(i)]);
    expect(office().cues).toHaveLength(40);
    expect(office().cues.at(-1)!.id).toBe('99');
    office().drop('m');
    expect(office().feeds).toEqual({});
  });
});

describe('floor', () => {
  const crowd = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `${i}`, room: ROOMS[i % ROOMS.length]!.id }));
  const floorFor = (n: number) => planFloor(desksNeeded(seat(new Map(), crowd(n))));
  const roomAt = (floor: Floor, { x, z }: Point) =>
    floor.rooms.find((r) => x > r.left && x < r.right && z > r.back && z < r.front)?.id;

  it.each([0, 1, 6, 30, 50, 120])('has a desk in the right room for each of %i agents', (n) => {
    const seating = seat(new Map(), crowd(n));
    const floor = floorFor(n);
    const taken = new Set<string>();
    for (const { room, slot } of seating.values()) {
      const desk = floor.desks.find((d) => d.room === room && d.slot === slot)!;
      expect(roomAt(floor, desk)).toBe(room);
      expect(roomAt(floor, visitorOf(desk))).toBe(room);
      taken.add(`${desk.x}/${desk.z}`);
    }
    expect(taken.size).toBe(n);
    for (const [i, a] of floor.desks.entries())
      for (const b of floor.desks.slice(i + 1))
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1.9);
    for (const [i, a] of floor.rooms.entries())
      for (const b of floor.rooms.slice(i + 1)) {
        const apart =
          a.right <= b.left + 1e-9 ||
          b.right <= a.left + 1e-9 ||
          a.front <= b.back + 1e-9 ||
          b.front <= a.back + 1e-9;
        expect(apart).toBe(true);
      }
    expect(roomAt(floor, commandSeat(floor))).toBe('mission');
  });
  it('is only as large as the agents need', () => {
    const size = (n: number) => {
      const { left, right, back, front } = floorFor(n);
      return (right - left) * (front - back);
    };
    const departments = (n: number) => floorFor(n).rooms.filter((r) => isDepartment(r.id));
    expect(floorFor(0).rooms.map((r) => r.id)).toEqual(['mission', 'cafe']);
    for (const n of [1, 3, 7]) expect(departments(n)).toHaveLength(n);
    expect(
      floorFor(1)
        .rooms.map((r) => r.id)
        .slice(-2),
    ).toEqual(['cafe', 'cinema']);
    for (const n of [0, 1, 3, 5, 7, 30]) expect(size(n)).toBeLessThan(size(n + 20));
    expect(size(1) / size(7)).toBeLessThan(0.4);
    // A room for one agent has no row of empty desks.
    expect(floorFor(1).desks).toHaveLength(2);
    const one = planFloor({ testing: 9 });
    expect(one.rooms.map((r) => r.id)).toEqual(['mission', 'testing', 'cafe', 'cinema']);
    expect(one.desks).toHaveLength(9);
  });
  it('has no hole in it, whatever the number of rooms', () => {
    for (let n = 0; n <= ROOMS.length; n++) {
      const { rooms, lounge, left, right, back, front, corridor } = floorFor(n);
      const areas = [...rooms, ...(lounge ? [lounge] : [])];
      const built = areas.reduce((sum, a) => sum + (a.right - a.left) * (a.front - a.back), 0);
      const hall = (right - left) * CORRIDOR;
      expect(built + hall).toBeCloseTo((right - left) * (front - back), 6);
      expect(back).toBeLessThan(corridor);
    }
  });
  it('grows around the rooms that are there', () => {
    const plan = (order: RoomId[]) =>
      planFloor(Object.fromEntries(order.map((id) => [id, 1])), order);
    let order: RoomId[] = [];
    let before = plan(order);
    for (const id of ['testing', 'open', 'management', 'security', 'development'] as const) {
      const needed = Object.fromEntries([...order, id].map((room) => [room, 1]));
      order = chooseRooms(order, needed);
      expect(order.at(-1)).toBe(id);
      const after = plan(order);
      for (const desk of before.desks) expect(after.desks).toContainEqual(desk);
      expect(commandSeat(after)).toEqual(commandSeat(before));
      expect(tableSpots(after)).toEqual(tableSpots(before));
      // The cinema opens with the first department.
      if (before.desks.length > 0) expect(breakSpots(after)).toEqual(breakSpots(before));
      expect(after.entrance).toEqual(before.entrance);
      before = after;
    }
  });
  it('gives the place of an empty room to another one', () => {
    const before = ['testing', 'open', 'security', 'management'] as const;
    expect(chooseRooms(before, { testing: 1, security: 1, management: 1 })).toEqual([
      'testing',
      'management',
      'security',
    ]);
    expect(chooseRooms(before, { testing: 1, security: 1, development: 1 })).toEqual([
      'testing',
      'development',
      'security',
    ]);
    expect(chooseRooms(before, {})).toEqual([]);
    expect(chooseRooms([], { open: 1, management: 2 })).toEqual(['management', 'open']);
  });
  it('has places to meet and to rest, next to each other and not inside each other', () => {
    for (const n of [1, 7, 50]) {
      const floor = floorFor(n);
      const spots = [...tableSpots(floor), ...breakSpots(floor)];
      expect(tableSpots(floor)).toHaveLength(12);
      expect(breakSpots(floor).filter((s) => s.room === 'cinema')).toHaveLength(6);
      expect(breakSpots(floor).filter((s) => s.room === 'cafe')).toHaveLength(8);
      for (const [i, a] of spots.entries()) {
        expect(roomAt(floor, a)).toBe(a.room);
        for (const b of [...spots.slice(i + 1), commandSeat(floor)])
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.6);
      }
    }
  });
  it('gives up desks when people leave', () => {
    const team = Array.from({ length: 9 }, (_, i) => ({ id: `${i}`, room: 'open' as const }));
    const full = seat(new Map(), team);
    expect(desksNeeded(full)).toEqual({ open: 9 });
    const rest = seat(full, [team[8]!, team[1]!]);
    expect(rest.get('1')).toEqual(full.get('1'));
    expect(desksNeeded(rest)).toEqual({ open: 2 });
  });
  it('lets everyone keep their desk while others come and go', () => {
    const team = ['a', 'b', 'c'].map((id) => ({ id, room: 'testing' as const }));
    const first = seat(new Map(), team);
    const later: Seating = seat(first, [{ id: 'new', room: 'testing' }, team[2]!, team[0]!]);
    expect(later.get('a')).toEqual(first.get('a'));
    expect(later.get('c')).toEqual(first.get('c'));
    expect(later.get('new')).toEqual(first.get('b'));
    const moved = seat(later, [{ id: 'a', room: 'security' }]);
    expect(moved.get('a')).toEqual({ room: 'security', slot: 0 });
  });
  it('lets people walk through doors, not through walls', () => {
    const floor = floorFor(30);
    const crossings = (path: Point[]) => {
      let last = roomAt(floor, path[0]!);
      const found: string[] = [];
      for (let i = 1; i < path.length; i++)
        for (let j = 1; j <= 40; j++) {
          const [p, q] = [path[i - 1]!, path[i]!];
          const point = { x: p.x + ((q.x - p.x) * j) / 40, z: p.z + ((q.z - p.z) * j) / 40 };
          const room = roomAt(floor, point);
          if (room === last) continue;
          // Whoever changes rooms is in the aisle, and passes the corridor.
          const passed = floor.rooms.find((r) => r.id === (room ?? last))!;
          expect(Math.abs(point.x - passed.aisle)).toBeLessThan(0.01);
          expect(room === undefined || last === undefined).toBe(true);
          last = room;
          found.push(room ?? 'corridor');
        }
      return found;
    };
    for (const a of floor.desks)
      for (const b of floor.desks) {
        if (a === b) continue;
        const path = walkBetween(floor, a, b);
        expect(path[0]).toEqual(chairOf(a));
        expect(path.at(-1)).toEqual(visitorOf(b));
        expect(crossings(path)).toEqual(a.room === b.room ? [] : ['corridor', b.room]);
      }
    for (const desk of floor.desks)
      expect(walkHome(floor, floor.entrance, desk).at(-1)).toEqual(chairOf(desk));
    // To the table, to the coffee and to the film, and back to work.
    const desk = floor.desks.at(-1)!;
    for (const spot of [...tableSpots(floor), ...breakSpots(floor)]) {
      const there = walkTo(floor, wayFrom(floor, desk), spot);
      expect(there.at(-1)).toMatchObject({ x: spot.x, z: spot.z });
      expect(crossings(there)).toEqual(['corridor', spot.room]);
      const back = walkTo(floor, wayFrom(floor, spot), desk);
      expect(back.at(-1)).toEqual(chairOf(desk));
      expect(crossings(back)).toEqual(['corridor', desk.room]);
    }
  });
});

describe('name tags', () => {
  const tag = (x: number, y: number, width = 80, height = 34): TagBox => ({ x, y, width, height });
  const covered = (tags: TagBox[], shifts = spread(tags)) => {
    const placed = shifts.map((shift, i) => ({
      ...tags[i]!,
      x: tags[i]!.x + shift.x,
      y: tags[i]!.y + shift.y,
    }));
    return placed.flatMap((a, i) =>
      placed
        .slice(i + 1)
        .filter(
          (b) =>
            Math.abs(a.x - b.x) < (a.width + b.width) / 2 &&
            a.y - a.height < b.y &&
            b.y - b.height < a.y,
        ),
    ).length;
  };

  it('stay where they are when there is room', () => {
    expect(spread([])).toEqual([]);
    expect(spread([tag(0, 0), tag(100, 0), tag(0, 60)])).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
  });
  it('make room to both sides when two agents stand together, in the order in which they stand', () => {
    const [left, right] = spread([tag(100, 200), tag(122, 198)]);
    expect(left!.x).toBeLessThan(-25);
    expect(right!.x).toBeCloseTo(-left!.x, 6);
    expect(left!.y).toBe(0);
    expect(covered([tag(100, 200), tag(122, 198)])).toBe(0);
  });
  it('go up when they are too wide to go aside', () => {
    const [front, behind] = spread([tag(100, 200, 200), tag(104, 180, 200)]);
    expect(front).toEqual({ x: 0, y: 0 });
    expect(behind!.y).toBeLessThan(-15);
  });
  it('never cover each other in an office with a dozen agents, wherever they are', () => {
    const at = (seed: number) => Math.abs(Math.sin(seed * 78.233) * 43758.5453) % 1;
    for (let office = 0; office < 300; office++) {
      const tags = Array.from({ length: 12 }, (_, i) => {
        const seed = office * 50 + i * 4 + 1;
        return tag(at(seed) * 700, at(seed + 1) * 380, 60 + at(seed + 2) * 70);
      });
      expect(covered(tags)).toBe(0);
    }
    expect(covered([tag(50, 50), tag(50, 50), tag(50, 50)])).toBe(0);
  });
  it('come to rest, and do not jump while agents pass each other', () => {
    const [width, height] = [80, 34];
    let shifts: Shift[] = [];
    const show = (tags: TagBox[], someoneWalks: boolean) => {
      const last = shifts;
      shifts = spreadOn(tags, last, 0.9, someoneWalks);
      return Math.max(
        ...shifts.map(({ x, y }, i) => Math.hypot(x - (last[i]?.x ?? x), y - (last[i]?.y ?? y))),
      );
    };
    const passing = (x: number) => [
      { x: 300, y: 200, width, height },
      { x, y: 206, width, height },
      { x: 420, y: 190, width, height },
    ];
    for (let x = 0; x <= 600; x += 3) {
      expect(show(passing(x), true)).toBeLessThan(height + 6);
      expect(covered(passing(x), shifts)).toBe(0);
    }
    // At rest, every name is as close to its agent as it can be, wherever it was before.
    for (const x of [330, 700]) {
      for (let i = 0; i < 120; i++) show(passing(x), false);
      expect(show(passing(x), false)).toBeLessThan(0.01);
      for (const [i, best] of spread(passing(x)).entries()) {
        expect(shifts[i]!.x).toBeCloseTo(best.x, 1);
        expect(shifts[i]!.y).toBeCloseTo(best.y, 1);
      }
    }
  });
});

it('has a name and a colour for every look', async () => {
  const { LOOK_LABELS, LOOK_TONES } = await import('../src/office/look');
  const looks = Object.keys(LOOK_LABELS) as Look[];
  expect(looks.filter((look) => !LOOK_TONES[look])).toEqual([]);
  expect(new Set(Object.values(LOOK_LABELS)).size).toBe(looks.length);
});
