import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER_ID, type StoredEvent } from '@missionglass/event-protocol/core';
import type { MissionStatus } from '@missionglass/mission-model';
import type { CrewMember } from '../src/office/crew';
import { cuesFrom } from '../src/office/cues';
import type { RoomId } from '../src/office/departments';
import { chairOf, chooseRooms, desksNeeded, planFloor, seat, visitorOf } from '../src/office/floor';
import { moodOfMission } from '../src/office/look';
import { Stage } from '../src/office/scene/stage';
import { crew, event, feedOf, from, received } from './office-events';

/** The whole way from events to movement, without a picture. */
class Theatre {
  readonly stage = new Stage();
  members: CrewMember[] = [];
  mission: MissionStatus | null = 'running';
  private seating = new Map();
  private rooms: RoomId[] = [];
  private events: StoredEvent[] = [];
  send(...added: StoredEvent[]) {
    const before = this.events;
    this.events = received([...before, ...added]);
    this.show(crew({ feeds: { m: feedOf(...this.events) } }));
    const now = Date.parse(added.at(-1)!.receivedAt) + 100;
    for (const cue of cuesFrom(before, this.events, now)) this.stage.play(cue);
  }
  show(members: CrewMember[]) {
    this.members = members;
    this.seating = seat(
      this.seating,
      members.map((m) => ({ id: m.id, room: m.assignment.room })),
    );
    const needed = desksNeeded(this.seating);
    this.rooms = chooseRooms(this.rooms, needed);
    const floor = planFloor(needed, this.rooms);
    this.stage.arrange(members, floor, this.seating, this.mission);
  }
  run(seconds: number) {
    for (let i = 0; i < seconds * 30; i++) this.stage.step(1 / 30);
  }
  /** Goes on until nothing across the room moves, and says how long that took. */
  settle() {
    let steps = 0;
    do this.stage.step(1 / 30);
    while (this.stage.pace === 'lively' && ++steps < 3000);
    expect(steps).toBeLessThan(3000);
    return steps / 30;
  }
  /** Goes on until everyone has met, and has got to where they work or rest. */
  arrive() {
    const isUnderWay = () =>
      [...this.stage.bodies.values()].some(({ walk, spot }) => walk || spot?.room === 'mission');
    let steps = 0;
    do this.stage.step(1 / 30);
    while (isUnderWay() && ++steps < 3000);
    expect(steps).toBeLessThan(3000);
    return steps / 30;
  }
  body = (id: string) => this.stage.find(id)!;
  look = (id: string) => this.body(id).look;
}

let play: Theatre;
beforeEach(() => {
  play = new Theatre();
  play.send(
    event(1, from('dev', 'agent.registered', { payload: { agentName: 'Nova', role: 'Coder' } })),
    event(
      2,
      from('qa', 'agent.registered', { payload: { agentName: 'Sherlock', role: 'Tester' } }),
    ),
  );
  play.settle();
});

describe('people', () => {
  it('sit at their desks when someone opens the office, and come in by the door later', () => {
    expect(play.body('dev')).toMatchObject({ walk: null, ...chairOf(play.body('dev').desk!) });
    play.send(event(3, from('new', 'agent.started')));
    expect(play.body('new').walk).not.toBeNull();
    expect(play.body('dev').walk).toBeNull();
    play.arrive();
    expect(play.body('new')).toMatchObject({ walk: null, ...chairOf(play.body('new').desk!) });
  });
  it('do not walk through each other when they arrive together', () => {
    const team = ['x', 'y', 'z'];
    play.send(...team.map((id, i) => event(3 + i, from(id, 'agent.started'))));
    play.run(0.5);
    const places = team.map((id) => play.body(id));
    for (const [i, a] of places.entries())
      for (const b of places.slice(i + 1)) expect(Math.abs(a.x - b.x)).toBeGreaterThan(1);
    play.arrive();
    for (const { walk } of places) expect(walk).toBeNull();
  });
  it('stay where they are while the office grows around them', () => {
    const { x, z } = play.body('dev');
    const { x: seatX, z: seatZ } = play.stage.commander!;
    const hired = (seconds: number, id: string, role: string) =>
      event(seconds, from(id, 'agent.registered', { payload: { agentName: id, role } }));
    play.send(hired(3, 'boss', 'Project Manager'));
    play.run(0.4);
    const walk = play.body('boss').walk;
    expect(walk).not.toBeNull();
    play.send(hired(4, 'guard', 'Security Engineer'), hired(5, 'sre', 'DevOps Engineer'));
    // Nobody who is on the way has to begin again because of a new room.
    expect(play.body('boss').walk).toBe(walk);
    expect(play.body('dev')).toMatchObject({ x, z, walk: null });
    expect(play.stage.commander).toMatchObject({ x: seatX, z: seatZ });
    play.arrive();
    for (const id of ['boss', 'guard', 'sre'])
      expect(play.body(id)).toMatchObject({ walk: null, ...chairOf(play.body(id).desk!) });
  });
  it('find their desks when the building is another one while they walk', () => {
    const team = Array.from({ length: 5 }, (_, i) => `t${i}`);
    play.send(event(3, from('x', 'agent.started')));
    play.run(0.6);
    play.send(...team.map((id, i) => event(4 + i, from(id, 'agent.started'))));
    play.run(0.6);
    play.show(play.members.filter((m) => m.id !== 'dev' && m.id !== 't1'));
    play.arrive();
    for (const body of play.stage.bodies.values())
      expect(body).toMatchObject({ walk: null, ...chairOf(body.desk!) });
  });
  it('are at rest at once when they belong to an old mission', () => {
    const old = {
      ...play.members[0]!,
      id: 'old',
      missionStatus: 'completed',
      look: 'done',
    } as const;
    play.show([...play.members, old]);
    const { spot, x, z } = play.body('old');
    expect(play.body('old').walk).toBeNull();
    expect(['cafe', 'cinema']).toContain(spot?.room);
    expect({ x, z }).toEqual({ x: spot!.x, z: spot!.z });
  });
  it('leave when their agent is removed', () => {
    play.show(play.members.filter((m) => m.id !== 'qa'));
    expect(play.stage.bodies.has('qa')).toBe(false);
    expect(play.stage.everybody().map((b) => b.id)).toEqual(['dev', USER_ID]);
  });
  it('take on each state that the agent reports, without leaving their chair', () => {
    const steps = [
      [from('dev', 'agent.started'), 'working'],
      [from('dev', 'agent.status.changed', { payload: { status: 'thinking' } }), 'thinking'],
      [from('dev', 'agent.tool.called', { payload: { toolName: 'grep' } }), 'tool'],
      [from('dev', 'agent.tool.completed', { payload: { toolName: 'grep' } }), 'working'],
      [from('dev', 'agent.paused'), 'blocked'],
      [from('dev', 'agent.resumed'), 'working'],
      [from('dev', 'agent.failed'), 'failed'],
    ] as const;
    const poses = new Set<string>();
    steps.forEach(([input, look], i) => {
      play.send(event(3 + i, input));
      expect(play.look('dev')).toBe(look);
      expect(play.body('dev').walk).toBeNull();
      play.run(2);
      poses.add(JSON.stringify(play.body('dev').pose));
    });
    expect(poses.size).toBe(steps.length);
    expect(play.look('qa')).toBe('starting');
  });
  it('are glad once when their work is done, and then sit back', () => {
    play.send(event(3, from('dev', 'agent.completed')));
    play.run(0.6);
    const glad = { ...play.body('dev').pose };
    play.settle();
    expect(play.body('dev').pose).not.toEqual(glad);
    expect(play.body('dev').settled).toBe(true);
  });
  it('move to another room only when they belong there', () => {
    const moved = play.members.map((m) =>
      m.id === 'dev' ? { ...m, assignment: { room: 'security', basis: 'profile' } as const } : m,
    );
    play.show(moved);
    expect(play.body('dev').walk).not.toBeNull();
    play.settle();
    const { desk } = play.body('dev');
    expect(desk!.room).toBe('security');
    expect(play.body('dev')).toMatchObject({ walk: null, ...chairOf(desk!) });
  });
});

describe('a mission', () => {
  const team = ['x', 'y', 'z'];
  const begin = () => play.send(...team.map((id, i) => event(3 + i, from(id, 'agent.started'))));
  const isAtTable = (id: string) =>
    play.body(id).spot?.room === 'mission' && play.body(id).walk === null;
  it('begins at the table with the person, and then everyone goes to work', () => {
    begin();
    for (const id of team) expect(play.body(id).spot?.room).toBe('mission');
    let [together, left] = [0, 0];
    const heard = new Set<string>();
    while (left === 0) {
      play.stage.step(1 / 30);
      if (team.every(isAtTable)) together += 1 / 30;
      for (const id of [USER_ID, ...team])
        if (together > 0 && play.body(id).pose.bendR > 1.2) heard.add(id);
      if (together > 0 && team.some((id) => !isAtTable(id))) left = together;
    }
    expect(left).toBeGreaterThan(3.5);
    expect(left).toBeLessThan(5);
    // It is a talk: the person says something, and so do the others.
    expect(heard).toContain(USER_ID);
    expect(heard.size).toBeGreaterThan(1);
    play.arrive();
    for (const id of team)
      expect(play.body(id)).toMatchObject({ spot: null, ...chairOf(play.body(id).desk!) });
    // Those who were at work already have not been disturbed.
    expect(play.body('dev')).toMatchObject({ spot: null, walk: null });
  });
  it('does not begin again while it goes on', () => {
    begin();
    play.arrive();
    play.send(event(9, from('x', 'agent.tool.called', { payload: { toolName: 'grep' } })));
    play.send(event(10, from('x', 'agent.paused')), event(11, from('x', 'agent.resumed')));
    play.run(5);
    expect(play.body('x')).toMatchObject({ spot: null, walk: null });
  });
  it('calls those who are in the office already when it is a new one', () => {
    const inMission = (missionId: string) => play.members.map((m) => ({ ...m, missionId }));
    play.show(inMission('next'));
    play.run(4);
    for (const id of ['dev', 'qa']) expect(play.body(id).spot?.room).toBe('mission');
    play.arrive();
    for (const id of ['dev', 'qa']) expect(play.body(id).spot).toBeNull();
    // Working in two missions at a time is no reason to go back and forth.
    play.show(inMission('m'));
    play.run(4);
    for (const id of ['dev', 'qa']) expect(play.body(id)).toMatchObject({ spot: null, walk: null });
  });
  it('has places at the table for twelve, and the others begin at their desks', () => {
    const crowd = Array.from({ length: 15 }, (_, i) => `c${i}`);
    play.send(...crowd.map((id, i) => event(3 + i, from(id, 'agent.started'))));
    expect(crowd.filter((id) => play.body(id).spot?.room === 'mission')).toHaveLength(12);
    const time = play.arrive();
    expect(time).toBeLessThan(30);
    for (const id of crowd) expect(play.body(id)).toMatchObject({ spot: null, walk: null });
  });
});

describe('a break', () => {
  const idle = (seconds: number, id: string) =>
    event(seconds, from(id, 'agent.status.changed', { payload: { status: 'idle' } }));
  const isResting = (id: string) =>
    ['cafe', 'cinema'].includes(play.body(id).spot?.room ?? '') && play.body(id).walk === null;
  it('is for agents that are idle or have finished, and ends when there is work', () => {
    play.send(idle(3, 'dev'), event(4, from('qa', 'agent.completed')));
    // A moment without work is no break yet.
    play.run(1);
    for (const id of ['dev', 'qa']) expect(play.body(id)).toMatchObject({ spot: null, walk: null });
    play.run(12);
    for (const id of ['dev', 'qa']) expect(isResting(id)).toBe(true);
    // The sign over the head still says what the agent reported.
    expect([play.look('dev'), play.look('qa')]).toEqual(['resting', 'done']);
    play.send(event(5, from('dev', 'agent.started')));
    play.run(10);
    expect(play.body('dev')).toMatchObject({ spot: null, ...chairOf(play.body('dev').desk!) });
    expect(isResting('qa')).toBe(true);
  });
  it('is not for those who wait, are paused, have failed or are silent', () => {
    const states = [
      from('dev', 'agent.status.changed', { payload: { status: 'waiting' } }),
      from('dev', 'agent.paused'),
      from('dev', 'agent.failed'),
    ];
    states.forEach((state, i) => {
      play.send(event(3 + i, state));
      play.run(8);
      expect(play.body('dev')).toMatchObject({ spot: null, walk: null });
    });
    play.show(play.members.map((m) => ({ ...m, look: 'quiet' as const })));
    play.run(8);
    expect(play.body('qa')).toMatchObject({ spot: null, walk: null });
  });
  it('is given up on the way when there is work again', () => {
    play.send(idle(3, 'dev'));
    while (!play.body('dev').walk) play.stage.step(1 / 30);
    play.run(1);
    const { x, z } = play.body('dev');
    play.send(event(4, from('dev', 'agent.started')));
    play.stage.step(1 / 30);
    // Turned round where it was, and not back at the start.
    expect(Math.hypot(play.body('dev').x - x, play.body('dev').z - z)).toBeLessThan(0.4);
    play.run(3);
    expect(play.body('dev')).toMatchObject({ spot: null, walk: null });
  });
  it('has one place for each, and whoever finds none rests at the desk', () => {
    const crowd = Array.from({ length: 20 }, (_, i) => `c${i}`);
    play.send(
      ...crowd.map((id, i) => event(3 + i, from(id, 'agent.started'))),
      ...crowd.map((id, i) => idle(30 + i, id)),
    );
    play.arrive();
    play.run(25);
    const resting = crowd.filter(isResting);
    expect(resting).toHaveLength(14);
    const places = resting.map((id) => `${play.body(id).x}/${play.body(id).z}`);
    expect(new Set(places).size).toBe(14);
    for (const id of crowd.filter((c) => !resting.includes(c)))
      expect(play.body(id)).toMatchObject({ spot: null, walk: null });
  });
  it('lights the room only while somebody is there, and the film does not run for ever', () => {
    const room = (id: 'cafe' | 'cinema') => play.stage.lights.get(id)!;
    const inUse = () => (['cafe', 'cinema'] as const).filter((id) => room(id).aim.level > 0.5);
    expect(inUse()).toEqual([]);
    play.send(idle(3, 'dev'), idle(4, 'qa'));
    play.run(15);
    const used = inUse();
    expect(used.length).toBeGreaterThan(0);
    const clock = room(used[0]!).clock;
    play.run(1);
    expect(room(used[0]!).clock).toBeGreaterThan(clock);
    // A resting office is not drawn. Otherwise it would cost power all day.
    play.mission = 'completed';
    play.show(play.members);
    play.run(130);
    expect(play.stage.pace).toBe('still');
    play.stage.fidget();
    play.run(1);
    expect(play.stage.pace).not.toBe('still');
    play.run(20);
    expect(play.stage.pace).toBe('still');
  });
  it('waits while the connection is lost, because nobody knows whether they still rest', () => {
    play.send(idle(3, 'dev'));
    play.stage.limit({ still: false, offline: true });
    play.run(10);
    expect(play.body('dev')).toMatchObject({ spot: null, walk: null });
    play.stage.limit({ still: false, offline: false });
    play.run(12);
    expect(isResting('dev')).toBe(true);
  });
  it('begins and ends without a walk for whoever asked for less motion', () => {
    play.stage.limit({ still: true, offline: false });
    play.send(idle(3, 'dev'));
    expect(isResting('dev')).toBe(true);
    play.send(event(4, from('dev', 'agent.started')));
    expect(play.body('dev')).toMatchObject({ spot: null, ...chairOf(play.body('dev').desk!) });
  });
});

describe('messages', () => {
  it('fly from sender to receiver, who stay seated', () => {
    play.send(event(3, from('dev', 'agent.message.sent', { receiverAgentId: 'qa' })));
    expect(play.stage.flights).toHaveLength(1);
    expect(play.body('dev').walk).toBeNull();
    play.settle();
    expect(play.stage.flights).toEqual([]);
  });
  it('are carried when they are handoffs: there and back again', () => {
    const { x, z } = play.body('dev');
    play.send(event(3, from('dev', 'agent.handoff', { receiverAgentId: 'qa' })));
    const goal = visitorOf(play.body('qa').desk!);
    let closest = Infinity;
    let carriedThere = false;
    do {
      play.stage.step(1 / 30);
      const { x, z, carries } = play.body('dev');
      const distance = Math.hypot(x - goal.x, z - goal.z);
      if (distance < 0.01) carriedThere ||= carries;
      closest = Math.min(closest, distance);
    } while (play.stage.pace === 'lively');
    expect(closest).toBeLessThan(0.01);
    expect(carriedThere).toBe(true);
    expect(play.body('dev')).toMatchObject({ x, z, walk: null, carries: false });
    expect(play.body('qa').walk).toBeNull();
  });
  it('are shown once, also when the same event is delivered again', () => {
    const handoff = event(3, from('dev', 'agent.handoff', { receiverAgentId: 'qa' }));
    play.send(handoff);
    play.settle();
    play.send(handoff);
    expect(play.body('dev').walk).toBeNull();
    expect(play.stage.flights).toEqual([]);
  });
  it('from the person start in the mission room, and unknown senders start nowhere', () => {
    play.stage.play({ id: '1', kind: 'handoff', from: USER_ID, to: 'dev' });
    const { commander, flights } = play.stage;
    expect(flights).toMatchObject([{ from: { x: commander!.x, z: commander!.z } }]);
    expect(commander!.walk).toBeNull();
    play.stage.play({ id: '2', kind: 'message', from: 'stranger', to: 'dev' });
    expect(play.stage.flights).toHaveLength(1);
  });
});

describe('light', () => {
  const light = (room: string) => play.stage.lights.get(room as 'testing')!;
  it('moves only in a room in which an agent works', () => {
    play.send(event(3, from('dev', 'agent.started')));
    const before = light('testing').clock;
    play.send(event(4, from('qa', 'agent.status.changed', { payload: { status: 'idle' } })));
    const idle = light('testing').clock;
    play.run(2);
    expect(light('development').clock).toBeGreaterThan(1.9);
    expect(light('testing').clock).toBe(idle);
    expect(idle).toBeGreaterThanOrEqual(before);
  });
  it('is gone with its room, so that an empty office rests', () => {
    play.send(event(3, from('dev', 'agent.tool.called', { payload: { toolName: 'grep' } })));
    play.settle();
    play.show(play.members.filter((m) => m.id !== 'dev'));
    expect([...play.stage.lights.keys()].sort()).toEqual(['cafe', 'cinema', 'mission', 'testing']);
  });
  it('warns of a failure, and says when a room is finished', () => {
    play.send(event(3, from('qa', 'agent.failed')));
    play.run(4);
    expect(light('testing')).toMatchObject({ mood: 'alarm' });
    expect(light('testing').alarm).toBeGreaterThan(0.95);
    play.send(event(4, from('dev', 'agent.completed')));
    expect(light('development').mood).toBe('done');
    expect(light('mission').mood).toBe(moodOfMission('running'));
  });
  it('calls the person when an agent is paused', () => {
    play.send(event(3, from('dev', 'agent.paused')));
    play.run(4);
    expect(light('mission').alarm).toBeGreaterThan(0.95);
    play.send(event(4, from('dev', 'agent.resumed')));
    play.run(4);
    expect(light('mission').alarm).toBeLessThan(0.05);
  });
});

describe('rest', () => {
  it('means that nothing is drawn while nobody works', () => {
    play.stage.arrange([], planFloor({}), new Map(), null);
    play.settle();
    play.run(3);
    expect(play.stage.pace).toBe('still');
  });
  it('comes at once when the connection is lost, and ends when it is back', () => {
    play.send(event(3, from('dev', 'agent.tool.called', { payload: { toolName: 'grep' } })));
    play.run(3);
    expect(play.stage.pace).not.toBe('still');
    play.stage.limit({ still: false, offline: true });
    play.run(3);
    const pose = { ...play.body('dev').pose };
    const clock = play.stage.lights.get('development')!.clock;
    expect(play.stage.pace).toBe('still');
    play.run(2);
    expect(play.body('dev').pose).toEqual(pose);
    expect(play.stage.lights.get('development')!.clock).toBe(clock);
    // What the agent was doing is still known. Only the movement stops.
    expect(play.look('dev')).toBe('tool');
    play.stage.limit({ still: false, offline: false });
    play.run(2);
    expect(play.stage.lights.get('development')!.clock).toBeGreaterThan(clock);
  });
  it('is what someone gets who asked for less motion', () => {
    play.stage.limit({ still: true, offline: false });
    play.send(
      event(3, from('dev', 'agent.handoff', { receiverAgentId: 'qa' })),
      event(4, from('new', 'agent.started')),
    );
    expect(play.stage.flights).toEqual([]);
    for (const { walk, desk, x, z } of play.stage.bodies.values()) {
      expect(walk).toBeNull();
      expect({ x, z }).toEqual(chairOf(desk!));
    }
    play.stage.step(1 / 30);
    play.stage.step(1 / 30);
    expect(play.stage.pace).toBe('still');
  });
  it('wakes the picture up when something happens', () => {
    const wake = vi.fn();
    const stop = play.stage.onWake(wake);
    play.send(event(3, from('dev', 'agent.started')));
    expect(wake).toHaveBeenCalled();
    stop();
    wake.mockClear();
    play.send(event(4, from('dev', 'agent.completed')));
    expect(wake).not.toHaveBeenCalled();
  });
});

it('never changes what the app says about an agent', () => {
  play.send(
    event(3, from('dev', 'agent.started')),
    event(4, from('dev', 'agent.handoff', { receiverAgentId: 'qa' })),
  );
  const before = structuredClone(play.members);
  Object.freeze(play.members);
  play.members.forEach(Object.freeze);
  play.settle();
  play.stage.fidget();
  play.run(5);
  expect(play.members).toEqual(before);
});
