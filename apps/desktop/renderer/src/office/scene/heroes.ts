import {
  BoxGeometry,
  BufferAttribute,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Role } from '../suits';

/** The part of a gear that has the colour of the suit, a dark part and a bright one. */
const [MAIN, DARK, METAL] = [1, 0.13, 0.55];
interface Placing {
  at?: [number, number, number];
  turn?: [number, number, number];
  size?: [number, number, number];
  shade?: number;
}
const color = new Color();

/** Moves a shape into place and gives it a shade of the suit's colour. */
function piece(shape: BufferGeometry, { at, turn, size, shade = MAIN }: Placing = {}) {
  const geometry = shape.index ? shape.toNonIndexed() : shape;
  geometry.applyMatrix4(
    new Matrix4().compose(
      new Vector3(...(at ?? [0, 0, 0])),
      new Quaternion().setFromEuler(new Euler(...(turn ?? [0, 0, 0]))),
      new Vector3(...(size ?? [1, 1, 1])),
    ),
  );
  geometry.deleteAttribute('uv');
  color.setScalar(shade);
  const { count } = geometry.attributes.position!;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  return geometry.setAttribute('color', new BufferAttribute(colors, 3));
}
/** The same piece on the right and on the left. */
const pair = (make: (side: 1 | -1) => BufferGeometry) => [make(1), make(-1)];
const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
const disc = (r: number, d: number) => new CylinderGeometry(r, r, d, 18);
const cap = (r: number) => new SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
const SIDEWAYS: [number, number, number] = [0, 0, Math.PI / 2];

/** What each role wears on the head. The middle of the helmet is at zero. */
const HEAD: Record<Role, () => BufferGeometry[]> = {
  // A crest of three blades.
  management: () => [
    piece(new ConeGeometry(0.036, 0.2, 4), {
      at: [0, 0.22, 0.03],
      turn: [-0.5, 0, 0],
      size: [0.5, 1, 1.4],
    }),
    ...pair((s) =>
      piece(new ConeGeometry(0.03, 0.15, 4), {
        at: [s * 0.085, 0.18, 0.04],
        turn: [-0.5, 0, -s * 0.42],
        size: [0.5, 1, 1.4],
      }),
    ),
    piece(new TorusGeometry(0.158, 0.014, 6, 28), {
      at: [0, 0.09, 0],
      turn: [Math.PI / 2 - 0.1, 0, 0],
    }),
  ],
  // Fins that sweep back, like the edges of a drawing.
  architecture: () => [
    ...pair((s) =>
      piece(box(0.018, 0.085, 0.25), { at: [s * 0.165, 0.075, -0.07], turn: [0.42, s * 0.12, 0] }),
    ),
    ...pair((s) => piece(disc(0.05, 0.03), { at: [s * 0.16, 0, 0], turn: SIDEWAYS, shade: METAL })),
  ],
  // One low ridge from the front to the back.
  development: () => [
    piece(new TorusGeometry(0.185, 0.026, 6, 20, 2.3), {
      at: [0, 0.012, -0.012],
      turn: [0, Math.PI / 2, 0.3],
      size: [1, 1, 0.8],
      shade: DARK,
    }),
    ...pair((s) =>
      piece(disc(0.058, 0.04), { at: [s * 0.158, -0.01, 0], turn: SIDEWAYS, shade: DARK }),
    ),
  ],
  // A magnifier over one eye, and an antenna.
  testing: () => [
    piece(disc(0.062, 0.07), {
      at: [-0.078, 0.03, 0.15],
      turn: [Math.PI / 2, 0, 0.12],
      shade: DARK,
    }),
    piece(new TorusGeometry(0.06, 0.013, 8, 20), { at: [-0.078, 0.03, 0.187] }),
    piece(disc(0.05, 0.04), { at: [0.158, 0, 0], turn: SIDEWAYS, shade: DARK }),
    piece(disc(0.008, 0.18), { at: [0.168, 0.12, -0.03], turn: [-0.25, 0, -0.1], shade: METAL }),
    piece(new SphereGeometry(0.018, 10, 8), { at: [0.178, 0.21, -0.055] }),
  ],
  // A heavy brow and a guard around the jaw.
  security: () => [
    piece(box(0.27, 0.05, 0.12), { at: [0, 0.092, 0.115], turn: [0.25, 0, 0], shade: DARK }),
    piece(new TorusGeometry(0.15, 0.035, 8, 20, Math.PI), {
      at: [0, -0.1, 0.015],
      turn: [Math.PI / 2, 0, 0],
    }),
    ...pair((s) =>
      piece(box(0.03, 0.045, 0.26), { at: [s * 0.07, 0.175, -0.02], turn: [-0.1, 0, 0] }),
    ),
  ],
  // A headset for the control room.
  operations: () => [
    piece(new TorusGeometry(0.182, 0.018, 8, 24, Math.PI), { at: [0, 0.012, -0.01], shade: DARK }),
    ...pair((s) =>
      piece(disc(0.066, 0.055), { at: [s * 0.168, -0.01, 0], turn: SIDEWAYS, shade: DARK }),
    ),
    piece(new TorusGeometry(0.15, 0.009, 6, 14, 1.2), {
      at: [0, -0.06, 0.03],
      turn: [Math.PI / 2, 0, 0],
      shade: METAL,
    }),
  ],
  open: () =>
    pair((s) => piece(disc(0.045, 0.03), { at: [s * 0.16, 0, 0], turn: SIDEWAYS, shade: METAL })),
  commander: () => [
    piece(new SphereGeometry(0.172, 18, 12, 0, Math.PI * 2, 0, 1.45), {
      at: [0, 0.03, -0.018],
      size: [1, 1.05, 1.02],
      shade: 0.6,
    }),
  ],
};

/** What each role wears on the shoulders, the chest and the back. */
const BODY: Record<Role, () => BufferGeometry[]> = {
  // A collar that stands up, and a short cape.
  management: () => [
    piece(new CylinderGeometry(0.19, 0.27, 0.56, 18, 3, true, Math.PI * 0.62, Math.PI * 0.76), {
      at: [0, -0.04, 0.0],
      size: [1.12, 1, 0.92],
    }),
    piece(new CylinderGeometry(0.15, 0.115, 0.1, 18, 1, true, Math.PI * 0.55, Math.PI * 0.9), {
      at: [0, 0.27, 0],
    }),
    ...pair((s) => piece(cap(0.085), { at: [s * 0.205, 0.19, 0], turn: [0, 0, -s * 0.5] })),
  ],
  // Two blades on the back, like a pair of compasses.
  architecture: () => [
    ...pair((s) =>
      piece(box(0.05, 0.42, 0.018), {
        at: [s * 0.13, 0.12, -0.17],
        turn: [-0.18, 0, -s * 0.42],
        shade: METAL,
      }),
    ),
    ...pair((s) => piece(cap(0.075), { at: [s * 0.205, 0.195, 0], turn: [0, 0, -s * 0.5] })),
    piece(box(0.018, 0.2, 0.01), { at: [0, -0.02, 0.137], shade: METAL }),
  ],
  // Plates on wide shoulders, and a pack.
  development: () => [
    ...pair((s) =>
      piece(box(0.15, 0.045, 0.19), { at: [s * 0.225, 0.225, 0], turn: [0, 0, -s * 0.32] }),
    ),
    ...pair((s) =>
      piece(box(0.11, 0.035, 0.15), {
        at: [s * 0.25, 0.185, 0],
        turn: [0, 0, -s * 0.5],
        shade: DARK,
      }),
    ),
    piece(box(0.22, 0.27, 0.1), { at: [0, 0.07, -0.175], shade: DARK }),
    piece(box(0.13, 0.03, 0.02), { at: [0, 0.12, -0.232] }),
    piece(box(0.13, 0.03, 0.02), { at: [0, 0.05, -0.232] }),
  ],
  // A belt across the chest with tools, and one shoulder guard.
  testing: () => [
    piece(box(0.045, 0.42, 0.02), {
      at: [0.005, 0.06, 0.133],
      turn: [-0.08, 0, 0.72],
      shade: DARK,
    }),
    piece(box(0.05, 0.05, 0.03), { at: [0.095, -0.03, 0.142], turn: [0, 0, 0.72], shade: METAL }),
    piece(cap(0.092), { at: [-0.205, 0.185, 0], turn: [0, 0, 0.5] }),
    piece(box(0.12, 0.17, 0.07), { at: [0.03, 0.03, -0.16], shade: DARK }),
  ],
  // Broad guards, and a plate with six corners.
  security: () => [
    ...pair((s) =>
      piece(cap(0.115), {
        at: [s * 0.215, 0.165, 0],
        turn: [0, 0, -s * 0.45],
        size: [1, 1.05, 1.1],
      }),
    ),
    ...pair((s) =>
      piece(new TorusGeometry(0.112, 0.012, 6, 22), {
        at: [s * 0.217, 0.168, 0],
        turn: [Math.PI / 2, s * 0.45, 0],
        shade: DARK,
      }),
    ),
    piece(new CylinderGeometry(0.19, 0.19, 0.03, 6), {
      at: [0, 0.05, -0.175],
      turn: [Math.PI / 2, 0, 0],
    }),
    piece(new CylinderGeometry(0.12, 0.12, 0.04, 6), {
      at: [0, 0.05, -0.18],
      turn: [Math.PI / 2, 0, 0],
      shade: DARK,
    }),
  ],
  // Two tanks and a harness.
  operations: () => [
    ...pair((s) =>
      piece(new CapsuleGeometry(0.055, 0.22, 4, 12), { at: [s * 0.075, 0.07, -0.185] }),
    ),
    ...pair((s) =>
      piece(box(0.035, 0.36, 0.018), {
        at: [s * 0.095, 0.08, 0.13],
        turn: [-0.08, 0, 0],
        shade: DARK,
      }),
    ),
    piece(box(0.24, 0.03, 0.018), { at: [0, 0.01, 0.137], shade: DARK }),
    ...pair((s) =>
      piece(cap(0.075), { at: [s * 0.205, 0.195, 0], turn: [0, 0, -s * 0.5], shade: DARK }),
    ),
  ],
  open: () => [
    piece(box(0.17, 0.22, 0.07), { at: [0, 0.07, -0.155], shade: METAL }),
    ...pair((s) =>
      piece(cap(0.068), { at: [s * 0.2, 0.195, 0], turn: [0, 0, -s * 0.5], shade: METAL }),
    ),
  ],
  commander: () => [
    ...pair((s) =>
      piece(box(0.1, 0.02, 0.12), { at: [s * 0.18, 0.235, 0], turn: [0, 0, -s * 0.3], shade: 0.6 }),
    ),
  ],
};

export const ROLES = Object.keys(HEAD) as Role[];
export const headGear = (role: Role) => mergeGeometries(HEAD[role]());
export const bodyGear = (role: Role) => mergeGeometries(BODY[role]());

/** Chest in the colour of the suit, and dark at the waist and under the arms. */
export function torsoShape(): BufferGeometry {
  const geometry = new CapsuleGeometry(0.152, 0.27, 10, 28);
  const at = geometry.attributes.position!;
  const colors = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const wide = 1 + Math.max(-0.22, Math.min(0.28, y * 1.0));
    const isChest = y > -0.02 + Math.abs(x) * 0.9;
    color.setScalar(isChest ? MAIN : 0.2).toArray(colors, i * 3);
    at.setXYZ(i, x * wide * 1.12, y, z * 0.86 * (isChest ? 1.04 : 1));
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A strip around the front of the head. Angles are measured from straight ahead. */
export function band(
  [from, to]: [number, number],
  [top, bottom]: [number, number],
  size: [number, number, number],
) {
  const shape = new SphereGeometry(1, 20, 8, Math.PI / 2 + from, to - from, top, bottom - top);
  return shape.scale(...size);
}
export const eyes = () =>
  mergeGeometries([
    band([0.16, 0.72], [1.45, 1.6], [0.167, 0.2, 0.136]),
    band([-0.72, -0.16], [1.45, 1.6], [0.167, 0.2, 0.136]),
  ]);
export const emblem = () => new CircleGeometry(0.042, 6);
