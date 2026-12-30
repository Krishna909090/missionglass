/** A name tag in the picture, in pixels. It stands on the point (x, y), the middle of its lower edge. */
export interface TagBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Shift {
  x: number;
  y: number;
}

const GAP = 4;
const ROUNDS = 12;
/** Further away from its agent than this, a name would say nothing. Then rather let it be covered. */
const FARTHEST = 300;

/**
 * How far each tag has to move so that none covers another. Neighbours make room to both sides, in the
 * order in which the agents stand. Where that would be too far, the tag of the one behind goes up.
 * `before` is where to begin, if they are moved already.
 */
export function spread(boxes: readonly TagBox[], before: readonly Shift[] = []): Shift[] {
  const start = boxes.map(({ x, y }, i) => ({
    x: x + (before[i]?.x ?? 0),
    y: y + (before[i]?.y ?? 0),
  }));
  const at = start.map((point) => ({ ...point }));
  /** How much two tags overlap: sideways, if `b` stays on its side of `a`, and in height. */
  const overlap = (a: number, b: number) => {
    const [one, other] = [boxes[a]!, boxes[b]!];
    const side = Math.sign(start[b]!.x - start[a]!.x) || 1;
    const lower = at[a]!.y >= at[b]!.y ? a : b;
    const between = Math.abs(at[a]!.y - at[b]!.y);
    const reach = (one.width + other.width) / 2 + GAP;
    const apart = at[b]!.x - at[a]!.x;
    return {
      side,
      upper: lower === a ? b : a,
      isClear: Math.abs(apart) >= reach || between >= boxes[lower]!.height + GAP,
      x: reach - side * apart,
      y: boxes[lower]!.height + GAP - between,
    };
  };

  for (let round = 0, isClear = false; round < ROUNDS && !isClear; round++) {
    isClear = true;
    for (let a = 0; a < boxes.length; a++)
      for (let b = a + 1; b < boxes.length; b++) {
        const { side, upper, x, y, isClear: isFree } = overlap(a, b);
        if (isFree) continue;
        isClear = false;
        if (x / 2 <= y * 1.2) {
          // A little more than needed, or the last pixels would take many rounds.
          at[a]!.x -= side * (x / 2 + 0.1);
          at[b]!.x += side * (x / 2 + 0.1);
        } else at[upper]!.y -= y + 0.1;
      }
  }
  // In a crowd, making room for one takes it from another. From the front to the back, whoever is
  // still covered goes up until there is nobody. Each of the others can be in the way only once.
  const order = at.map((_, i) => i).sort((a, b) => at[b]!.y - at[a]!.y || a - b);
  for (const [place, i] of order.entries())
    for (let tries = 0; tries < place; tries++) {
      const blocker = order.slice(0, place).find((k) => !overlap(i, k).isClear);
      if (blocker === undefined) break;
      at[i]!.y = at[blocker]!.y - boxes[blocker]!.height - GAP - 0.1;
    }
  return at.map(({ x, y }, i) => {
    const shift = { x: x - boxes[i]!.x, y: y - boxes[i]!.y };
    return Math.hypot(shift.x, shift.y) > FARTHEST ? { x: 0, y: 0 } : shift;
  });
}

/**
 * The same, one picture later. `last` is how far each tag was moved in the picture before, and `stays`
 * how much of that is left by now, from 0 to 1.
 */
export function spreadOn(
  boxes: readonly TagBox[],
  last: readonly (Shift | undefined)[],
  stays: number,
  someoneWalks: boolean,
): Shift[] {
  const pull = (from: Shift, to: Shift) => ({
    x: to.x + (from.x - to.x) * stays,
    y: to.y + (from.y - to.y) * stays,
  });
  // The best places are others in every picture while people pass each other, and the names would
  // jump about. So each is drawn back to its agent, and makes room only as far as it has to.
  if (someoneWalks)
    return spread(
      boxes,
      last.map((shift) => pull(shift ?? HERE, HERE)),
    );
  return spread(boxes).map((best, i) => pull(last[i] ?? best, best));
}
const HERE: Shift = { x: 0, y: 0 };
