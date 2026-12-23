import { describe, expect, it } from 'vitest';
import type { MissionglassEvent, StoredEvent } from '@missionglass/event-protocol/core';
import { advance, freshEvents, land, startFlow } from '../src/mission/network/flow';
import {
  boundsOf,
  BOX,
  boxOffset,
  CORE,
  covered,
  layout,
  normalAt,
  obstacles,
  ORB,
  pointAt,
  ringArcs,
  route,
  type Place,
} from '../src/mission/network/geometry';
import { monograms } from '../src/mission/network/monogram';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `agent-${i}`);

const SHAPES = [0.8, 1.2, 1.6, 2];
const counts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 20, 35, 50];
const cases = SHAPES.flatMap((shape) => counts.map((n) => [n, shape] as const));

describe('layout', () => {
  it.each(cases)('keeps %i agents apart in a window %f times as wide as high', (n, shape) => {
    const places = [...layout(ids(n), shape).values()];
    expect(places).toHaveLength(n);
    for (const [i, a] of places.entries()) {
      expect(Math.hypot(a.x, a.y)).toBeGreaterThan(CORE + ORB + 30);
      for (const b of places.slice(i + 1)) {
        // Room for a line with its count between any two agents.
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(200);
        const [p, q] = [a, b].map((place) => {
          const offset = boxOffset(place.label);
          return { x: place.x - offset.x, y: place.y - offset.y };
        });
        const overlapX = BOX.width - 24 - Math.abs(p!.x - q!.x);
        const overlapY = BOX.height - 24 - Math.abs(p!.y - q!.y);
        expect(Math.min(overlapX, overlapY)).toBeLessThanOrEqual(0);
      }
    }
  });
  it('gives the same agents the same places every time', () =>
    expect([...layout(ids(7), 1.6)]).toEqual([...layout(ids(7), 1.6)]));
  it('uses the width of a wide window and the height of a narrow one', () => {
    const spread = (n: number, shape: number) => {
      const { width, height } = boundsOf(layout(ids(n), shape).values());
      return width / height;
    };
    for (const n of [4, 6, 10, 30]) expect(spread(n, 2)).toBeGreaterThan(spread(n, 0.8));
  });
  it('leaves room for text beyond a line between agents that stand side by side', () => {
    const extra = (n: number) => {
      const places = [...layout(ids(n)).values()];
      const ys = places.map((p) => p.y - boxOffset(p.label).y);
      const boxes = Math.max(...ys) + BOX.height - Math.min(...ys);
      return boundsOf(places).height - boxes;
    };
    // Three agents: one on top, two side by side below. Four: two pairs.
    expect(extra(3)).toBe(36);
    expect(extra(4)).toBe(72);
  });
  it('contains every box', () => {
    const places = layout(ids(20));
    const bounds = boundsOf(places.values());
    for (const place of places.values()) {
      expect(place.x - BOX.width / 2).toBeGreaterThanOrEqual(bounds.x);
      expect(place.x + BOX.width / 2).toBeLessThanOrEqual(bounds.x + bounds.width);
    }
  });
});

describe('routes', () => {
  it.each([2, 3, 4, 5, 6, 8, 10])('stay clear of the core with %i agents', (n) => {
    for (const shape of SHAPES) clearOfCore([...layout(ids(n), shape).values()]);
  });
  function clearOfCore(places: Place[]) {
    for (const [i, a] of places.entries())
      for (const [j, b] of places.entries()) {
        if (i === j) continue;
        const curve = route(a, b, i < j);
        for (let t = 0; t <= 1; t += 0.05) {
          const p = pointAt(curve, t);
          expect(Math.hypot(p.x, p.y)).toBeGreaterThan(CORE + 10);
        }
      }
  }
  it('gives both directions of a pair their own line', () => {
    for (const n of [2, 3, 4]) {
      const [a, b, c] = [...layout(ids(n)).values()];
      for (const [from, to] of [[a!, b!], ...(c ? [[a!, c]] : [])]) {
        const there = route(from!, to!, true).apex;
        const back = route(to!, from!, false).apex;
        // A line can be clicked within 10 pixels of it, so two lines need more than 20 between them.
        expect(Math.hypot(there.x - back.x, there.y - back.y)).toBeGreaterThan(26);
      }
    }
  });
});

describe('text beside a line', () => {
  it('finds the side of a line that faces away from the core', () => {
    const [a, b, c] = [...layout(ids(3)).values()];
    for (const [from, to] of [
      [a!, b!],
      [b!, c!],
      [c!, a!],
    ]) {
      const curve = route(from!, to!, true);
      for (const t of [0.25, 0.5, 0.75]) {
        const at = pointAt(curve, t);
        const away = normalAt(curve, t);
        expect(Math.hypot(away.x, away.y)).toBeCloseTo(1);
        expect(Math.hypot(at.x + away.x * 50, at.y + away.y * 50)).toBeGreaterThan(
          Math.hypot(at.x, at.y),
        );
      }
    }
  });
  it('measures how much one box hides of another', () => {
    const box = { x: 0, y: 0, halfX: 10, halfY: 10 };
    expect(covered(box, { ...box, x: 30 })).toBe(0);
    expect(covered(box, { ...box, x: 10 })).toBeCloseTo(0.5);
    expect(covered(box, { x: 0, y: 0, halfX: 50, halfY: 50 })).toBe(1);
  });
  it('treats every agent and the core as something not to cover', () => {
    const places = [...layout(ids(4)).values()];
    const spots = obstacles(places);
    expect(spots).toHaveLength(5);
    for (const place of places)
      expect(spots.some((s) => covered({ ...place, halfX: ORB, halfY: ORB }, s) === 1)).toBe(true);
  });
});

describe('ring', () => {
  it('closes only when the mission has ended', () => {
    const reach = (closed: boolean) =>
      ringArcs([5, 0, 20], closed).reduce((sum, arc) => sum + arc.length, 0);
    expect(reach(false)).toBeCloseTo(0.8);
    expect(reach(true)).toBeCloseTo(1);
    expect(Math.min(...ringArcs([5, 0, 20], true).map((a) => a.length))).toBeGreaterThan(0.05);
    expect(ringArcs([], false)).toEqual([]);
  });
});

const event = (n: number, input: Partial<MissionglassEvent> = {}): StoredEvent => ({
  schemaVersion: '1.0',
  eventId: `e${n}`,
  eventType: 'agent.message.sent',
  agentId: 'a',
  receiverAgentId: 'b',
  projectId: 'p',
  missionId: 'm',
  occurredAt: new Date(n * 1000).toISOString(),
  receivedAt: new Date(n * 1000).toISOString(),
  seq: n,
  ...input,
});
const events = Array.from({ length: 60 }, (_, i) => event(i));
/** A moment at which every test event has just been received. */
const NOW = 15_000;

describe('flow', () => {
  const fresh = (from: number, to: number, before: 'live' | 'playing' | 'still', mode = before) =>
    freshEvents(startFlow(events.slice(0, from), before), events.slice(0, to), mode, NOW).length;

  it('animates what arrives live and each step of a replay', () => {
    expect(fresh(10, 13, 'live')).toBe(3);
    expect(fresh(10, 11, 'playing')).toBe(1);
    // Replay stops by itself on its last event, which still has to be seen.
    expect(fresh(59, 60, 'playing', 'still')).toBe(1);
  });
  it('animates nothing when a position is chosen or a history is loaded', () => {
    expect(fresh(10, 30, 'still')).toBe(0);
    expect(fresh(10, 30, 'still', 'live')).toBe(0);
    expect(fresh(1, 60, 'live')).toBe(0);
    expect(fresh(30, 10, 'live', 'still')).toBe(0);
    expect(fresh(10, 10, 'live')).toBe(0);
  });
  it('does not animate old events that were only just loaded', () => {
    const later = NOW + 60_000;
    const load = (to: number, mode: 'live' | 'playing') =>
      freshEvents(startFlow(events.slice(0, 10), mode), events.slice(0, to), mode, later).length;
    expect(load(11, 'live')).toBe(0);
    expect(load(14, 'live')).toBe(0);
    // A replay shows old events on purpose.
    expect(load(11, 'playing')).toBe(1);
  });
  it('notices a late event that belongs before others', () => {
    const late = [events[0]!, event(99), events[1]!];
    expect(freshEvents(startFlow(events.slice(0, 2), 'live'), late, 'live', 100_000)).toEqual([
      late[1],
    ]);
  });

  it('turns only messages and handoffs into flights, in the direction they were sent', () => {
    const next = [
      event(1, { payload: { message: 'Hi' } }),
      event(2, { eventType: 'agent.message.received', agentId: 'b', receiverAgentId: 'a' }),
      event(3, { eventType: 'agent.handoff', payload: { withheld: ['message'] } }),
      event(4, { eventType: 'agent.tool.called', payload: { toolName: 't' } }),
    ];
    const flow = advance(startFlow([], 'live'), next, 'live', NOW);
    expect(flow.flights).toEqual([
      { id: 'e1', from: 'a', to: 'b', kind: 'message', text: 'Hi', withheld: false },
      { id: 'e3', from: 'a', to: 'b', kind: 'handoff', text: null, withheld: true },
    ]);
    expect(land(flow, 'e1').flights.map((f) => f.id)).toEqual(['e3']);
    expect(advance(flow, next.slice(0, 1), 'still', NOW).flights).toEqual([]);
  });
  it('drops messages that were under way when another position is chosen', () => {
    const under = advance(
      startFlow(events.slice(0, 10), 'playing'),
      events.slice(0, 11),
      'playing',
      NOW,
    );
    expect(under.flights).toHaveLength(1);
    const to = (length: number, mode: 'live' | 'still') =>
      advance(under, events.slice(0, length), mode, NOW).flights.length;
    expect(to(5, 'still')).toBe(0);
    expect(to(30, 'still')).toBe(0);
    expect(to(30, 'live')).toBe(0);
    // Pausing is not a jump: the message still arrives.
    expect(to(11, 'still')).toBe(1);
  });
  it('celebrates an ending only when it is seen', () => {
    const done = event(5, { eventType: 'mission.completed' });
    const seen = advance(startFlow([events[0]!], 'live'), [events[0]!, done], 'live', NOW);
    expect(seen.finale).toEqual({ id: 'e5', status: 'completed' });
    expect(advance(seen, [events[0]!], 'still', NOW).finale).toBeNull();
    expect(startFlow([done], 'live').finale).toBeNull();
  });
});

it('gives every agent its own two characters', () => {
  const names = [
    'Researcher',
    'Reviewer',
    'Code Reviewer',
    'Worker 12',
    'Worker 13',
    'a',
    '',
    '作家',
  ];
  const marks = monograms(names.map((name, i) => ({ id: String(i), name })));
  expect(new Set(marks.values()).size).toBe(names.length);
  expect([...marks.values()].slice(0, 5)).toEqual(['Re', 'Rv', 'CR', 'W12', 'W13']);
  const many = monograms(ids(50).map((id) => ({ id, name: 'Same' })));
  expect(new Set(many.values()).size).toBe(50);
});
