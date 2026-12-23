/** Where agents stand and how lines run between them. The mission core is always at 0, 0. */
export interface Point {
  x: number;
  y: number;
}
export interface Place extends Point {
  /** Labels point away from the core, so lines towards it stay readable. */
  label: 'above' | 'below';
}
export interface Rect extends Point {
  width: number;
  height: number;
}

export const ORB = 44;
export const CORE = 92;
/** The box React Flow knows about: the orb with its label. */
export const BOX = { width: 180, height: 180 };
/** From the edge of the box to the middle of the orb, on the side without the label. */
export const HEAD = 58;
/** From the middle of the orb to its label, which has to stay clear of the rings around the orb. */
export const LABEL_AT = ORB + 18;

/** Room around the network, so that nothing touches the edge of the window. */
export const MARGIN = 26;

export const boxOffset = (label: Place['label']): Point => ({
  x: BOX.width / 2,
  y: label === 'below' ? HEAD : BOX.height - HEAD,
});

/**
 * Angles that are equally far apart along the ellipse, because equal angles would crowd its sides.
 * `turn` moves all of them by that part of the distance between two agents.
 */
function evenAngles(size: number, turn: number, rx: number, ry: number): number[] {
  const steps = 360;
  const angleOf = (step: number) => -Math.PI / 2 + (step / steps) * 2 * Math.PI;
  const at = (step: number) => ({
    x: rx * Math.cos(angleOf(step)),
    y: ry * Math.sin(angleOf(step)),
  });
  const lengths = [0];
  for (let i = 1; i <= steps; i++) {
    const [a, b] = [at(i - 1), at(i)];
    lengths.push(lengths[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const whole = lengths[steps]!;
  return Array.from({ length: size }, (_, i) => {
    const wanted = (((i + turn + size) % size) / size) * whole;
    const after = Math.max(
      1,
      lengths.findIndex((length) => length >= wanted),
    );
    const before = lengths[after - 1]!;
    return angleOf(after - 1 + (wanted - before) / (lengths[after]! - before));
  });
}

function ring(size: number, turn: number, rx: number, ry: number): Place[] {
  return evenAngles(size, turn, rx, ry).map((angle) => {
    const y = Math.round(ry * Math.sin(angle));
    return { x: Math.round(rx * Math.cos(angle)), y, label: y < -20 ? 'above' : 'below' };
  });
}

/** Ellipses that are tried, as width over height. */
const SHAPES = [0.8, 1, 1.3, 1.67, 2, 2.4, 2.8, 3.3];
/** A label rarely fills its box, so boxes may come this close. */
const SLACK = 20;
/** Between two agents there has to be room for a line with its count. */
const REACH = 236;
const INNER_RING = 10;

/** Whether a ring is clear of itself, of the ring inside it and of the core. */
function fits(places: Place[], inside: Place[] | null): boolean {
  const boxes = [...places, ...(inside ?? [])].map((place) => {
    const offset = boxOffset(place.label);
    return { x: place.x - offset.x, y: place.y - offset.y, at: place };
  });
  return places.every((place, i) => {
    if (!inside) {
      if (Math.hypot(place.x, place.y) < CORE + ORB + 40) return false;
      // Beside the core there is more room than above and below it, where the label is.
      if (Math.abs(place.x) < CORE + ORB + 60 && Math.abs(place.y) < CORE + ORB + 56) return false;
      // A line to the agent on the other side has to pass the core in a wide curve.
      if (Math.abs(place.y) < 70 && Math.abs(place.x) < 300) return false;
    }
    return boxes.every((box, j) => {
      if (j <= i) return true;
      if (Math.hypot(place.x - box.at.x, place.y - box.at.y) < REACH) return false;
      const overlap = Math.min(
        BOX.width - SLACK - Math.abs(boxes[i]!.x - box.x),
        BOX.height - SLACK - Math.abs(boxes[i]!.y - box.y),
      );
      return overlap <= 0;
    });
  });
}

/** The smallest rings of one shape that hold everyone. More than ten agents fill further rings. */
function arrange(n: number, shape: number): Place[] {
  const all: Place[] = [];
  let [rx, ry] = [0, 0];
  let inside: Place[] | null = null;
  for (let k = 0; all.length < n; k++) {
    const size = Math.min(n - all.length, INNER_RING + k * 7);
    // One agent stands on top. An even number leaves the top free, which suits a wide window.
    const turn = (size % 2 === 0 ? -0.5 : 0) + (k % 2) * 0.5;
    let places: Place[];
    for (let grow = inside ? 150 : 100; ; grow += inside ? 14 : 4) {
      const next: [number, number] = inside
        ? [rx + Math.round(grow * 1.15), ry + grow]
        : [Math.round(shape * grow), grow];
      places = ring(size, turn, ...next);
      if (fits(places, inside) || grow > 2000) {
        [rx, ry] = next;
        break;
      }
    }
    all.push(...places);
    inside = places;
  }
  return all;
}

const arranged = new Map<string, Place[]>();

/**
 * Agents stand on ellipses around the core, in the order they appeared. Of the shapes that fit,
 * the one that shows them largest in a window of this width over height is used. Among shapes
 * that are about as good, the widest one wins, because lines and their text need room sideways.
 */
export function layout(ids: readonly string[], aspect = 1.6): Map<string, Place> {
  const key = `${ids.length} ${aspect}`;
  let places = arranged.get(key);
  if (!places) {
    const shapes = ids.length > INNER_RING ? SHAPES.filter((_, i) => i % 2 === 1) : SHAPES;
    const tried = shapes.map((shape) => {
      const candidate = arrange(ids.length, shape);
      const bounds = boundsOf(candidate);
      const zoom = Math.min(aspect / (bounds.width + 2 * MARGIN), 1 / (bounds.height + 2 * MARGIN));
      return { candidate, zoom };
    });
    const best = Math.max(...tried.map((t) => t.zoom));
    places = tried.findLast((t) => t.zoom >= best * 0.985)!.candidate;
    arranged.set(key, places);
  }
  return new Map(ids.map((id, i) => [id, places[i]!]));
}

/** A line between two agents that stand side by side bulges up or down. Its text needs room. */
const TEXT_ROOM = 36;
const LEVEL = 40;

export function boundsOf(places: Iterable<Place>): Rect {
  let [left, top, right, bottom] = [-CORE - 20, -CORE - 20, CORE + 20, CORE + 20];
  const all = [...places];
  for (const place of all) {
    const offset = boxOffset(place.label);
    left = Math.min(left, place.x - offset.x);
    top = Math.min(top, place.y - offset.y);
    right = Math.max(right, place.x - offset.x + BOX.width);
    bottom = Math.max(bottom, place.y - offset.y + BOX.height);
  }
  const heights = all.map((place) => place.y).sort((a, b) => a - b);
  if (heights.length > 1) {
    if (heights[1]! - heights[0]! < LEVEL) top -= TEXT_ROOM;
    if (heights.at(-1)! - heights.at(-2)! < LEVEL) bottom += TEXT_ROOM;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export interface Curve {
  start: Point;
  control: Point;
  end: Point;
  /** The middle of the curve. */
  apex: Point;
  /** From the core towards the apex, length 1. Text beside the line goes this way. */
  outward: Point;
  /** The two agents face each other across the core, so each direction passes it on its own side. */
  around: boolean;
}

const along = (from: Point, to: Point, distance: number): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return {
    x: from.x + ((to.x - from.x) / length) * distance,
    y: from.y + ((to.y - from.y) / length) * distance,
  };
};

export function pointAt(
  { start, control, end }: Pick<Curve, 'start' | 'control' | 'end'>,
  t: number,
) {
  const a = (1 - t) * (1 - t);
  const b = 2 * (1 - t) * t;
  const c = t * t;
  return {
    x: a * start.x + b * control.x + c * end.x,
    y: a * start.y + b * control.y + c * end.y,
  };
}

const clearance = (curve: Pick<Curve, 'start' | 'control' | 'end'>) => {
  let nearest = Infinity;
  for (let i = 0; i <= 16; i++) {
    const p = pointAt(curve, i / 16);
    nearest = Math.min(nearest, Math.hypot(p.x, p.y));
  }
  return nearest;
};

/**
 * A curve from one orb to another that keeps clear of the core. `forward` tells the two directions
 * of a pair apart, so each gets its own line.
 */
export function route(from: Point, to: Point, forward: boolean): Curve {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const normal = { x: (to.y - from.y) / length, y: -(to.x - from.x) / length };
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const coreSide = -(middle.x * normal.x + middle.y * normal.y);
  // Agents on opposite sides of the core: each direction goes round its own side.
  const opposite = Math.abs(coreSide) < 36;
  const side = opposite ? 1 : coreSide > 0 ? -1 : 1;
  const curve = (bend: number) => {
    const control = {
      x: middle.x + normal.x * bend * side,
      y: middle.y + normal.y * bend * side,
    };
    return { start: along(from, control, ORB + 9), control, end: along(to, control, ORB + 15) };
  };
  // A line between agents that stand side by side stays flat, which leaves room for its text.
  const level = 1 - Math.abs(to.y - from.y) / length;
  let bend = Math.min(80, 26 + length * 0.1) * (1 - 0.62 * level * level);
  while (clearance(curve(bend)) < CORE + 24 && bend < 900) bend += 16;
  if (!opposite && !forward) bend += 56;
  const chosen = curve(bend);
  const apex = pointAt(chosen, 0.5);
  const reach = Math.hypot(apex.x, apex.y) || 1;
  return {
    ...chosen,
    apex,
    outward: { x: apex.x / reach, y: apex.y / reach },
    around: opposite,
  };
}

/** The direction straight away from the curve at `t`, on the side that faces away from the core. */
export function normalAt({ start, control, end }: Curve, t: number): Point {
  const tangent = {
    x: (1 - t) * (control.x - start.x) + t * (end.x - control.x),
    y: (1 - t) * (control.y - start.y) + t * (end.y - control.y),
  };
  const length = Math.hypot(tangent.x, tangent.y) || 1;
  const normal = { x: tangent.y / length, y: -tangent.x / length };
  const at = pointAt({ start, control, end }, t);
  return normal.x * at.x + normal.y * at.y >= 0 ? normal : { x: -normal.x, y: -normal.y };
}

/** How much of `a` is covered by `b`, from 0 to 1. Both are given by their middle and half size. */
export function covered(a: Spot, b: Spot): number {
  const x = Math.min(a.x + a.halfX, b.x + b.halfX) - Math.max(a.x - a.halfX, b.x - b.halfX);
  const y = Math.min(a.y + a.halfY, b.y + b.halfY) - Math.max(a.y - a.halfY, b.y - b.halfY);
  return x <= 0 || y <= 0 ? 0 : (x * y) / (4 * a.halfX * a.halfY);
}
export interface Spot extends Point {
  halfX: number;
  halfY: number;
}

/** What a text must not cover: every agent with its label, and the core. */
export function obstacles(places: Iterable<Place>): Spot[] {
  const spots: Spot[] = [{ x: 0, y: 0, halfX: CORE + 12, halfY: CORE + 12 }];
  for (const place of places) {
    const offset = boxOffset(place.label);
    spots.push({
      x: place.x - offset.x + BOX.width / 2,
      y: place.y - offset.y + BOX.height / 2,
      halfX: BOX.width / 2 - 6,
      halfY: BOX.height / 2 - 6,
    });
  }
  return spots;
}

export const pathOf = ({ start, control, end }: Curve) =>
  `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`;

/** How far each stage reaches round the ring, from 0 to 1. A gap stays while the mission is open. */
export function ringArcs(
  durations: readonly number[],
  closed: boolean,
): { from: number; length: number }[] {
  if (durations.length === 0) return [];
  const room = closed ? 1 : 0.8;
  const total = durations.reduce((sum, d) => sum + d, 0);
  // Very short stages still have to be visible.
  const smallest = Math.min(0.08, 0.6 / durations.length);
  const weights = durations.map((d) => Math.max(total > 0 ? d / total : 0, smallest));
  const sum = weights.reduce((a, b) => a + b, 0);
  let from = 0;
  return weights.map((weight) => {
    const arc = { from, length: (weight / sum) * room };
    from += arc.length;
    return arc;
  });
}
