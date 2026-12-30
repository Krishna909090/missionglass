import { Object3D } from 'three';
import type { Spot } from '../floor';
import type { Look } from '../look';

/** The joints of a character. Angles are in radians, `hips` is a height in metres. */
export interface Pose {
  hips: number;
  lean: number;
  nod: number;
  turn: number;
  /** Per arm: raised to the front, spread to the side, bent. */
  armL: number;
  sideL: number;
  bendL: number;
  armR: number;
  sideR: number;
  bendR: number;
  legL: number;
  kneeL: number;
  legR: number;
  kneeR: number;
}
export const JOINTS = [
  'hips',
  'lean',
  'nod',
  'turn',
  'armL',
  'sideL',
  'bendL',
  'armR',
  'sideR',
  'bendR',
  'legL',
  'kneeL',
  'legR',
  'kneeR',
] as const satisfies (keyof Pose)[];

const SEATED: Pose = {
  hips: 0.52,
  lean: 0.02,
  nod: 0.1,
  turn: 0,
  armL: 0.55,
  sideL: 0.1,
  bendL: 0.75,
  armR: 0.55,
  sideR: 0.1,
  bendR: 0.75,
  legL: 1.5,
  kneeL: 1.5,
  legR: 1.5,
  kneeR: 1.5,
};
const TYPING: Pose = {
  ...SEATED,
  lean: 0.12,
  nod: 0.16,
  armL: 0.62,
  sideL: 0.02,
  bendL: 1.02,
  armR: 0.62,
  sideR: 0.02,
  bendR: 1.02,
};
const STANDING: Pose = {
  hips: 0.86,
  lean: 0,
  nod: 0.04,
  turn: 0,
  armL: 0.05,
  sideL: 0.09,
  bendL: 0.18,
  armR: 0.05,
  sideR: 0.09,
  bendR: 0.18,
  legL: 0,
  kneeL: 0,
  legR: 0,
  kneeR: 0,
};

const POSES: Record<Look, Pose> = {
  absent: SEATED,
  starting: { ...SEATED, nod: 0.02, armR: 0.95, bendR: 0.75 },
  working: TYPING,
  tool: TYPING,
  thinking: { ...SEATED, lean: 0.1, nod: 0.12, turn: 0.22, armR: 0.95, sideR: -0.32, bendR: 2.05 },
  talking: { ...SEATED, nod: -0.02, armL: 0.7, bendL: 1.25, armR: 0.8, bendR: 1.4, sideR: 0.2 },
  waiting: { ...SEATED, lean: -0.16, nod: 0.02, armL: 0.6, armR: 0.6, bendL: 1.6, bendR: 1.6 },
  resting: { ...SEATED, lean: -0.1 },
  blocked: { ...SEATED, nod: -0.06, armR: 2.85, sideR: 0.12, bendR: 0.22 },
  failed: {
    ...SEATED,
    lean: 0.42,
    nod: 0.5,
    armL: 1.05,
    bendL: 0.55,
    armR: 1.05,
    bendR: 0.55,
  },
  done: {
    ...SEATED,
    lean: -0.2,
    nod: -0.04,
    armL: 2.55,
    sideL: 0.62,
    bendL: 2.2,
    armR: 2.55,
    sideR: 0.62,
    bendR: 2.2,
  },
  stopped: { ...SEATED, lean: 0.16, nod: 0.52 },
  quiet: SEATED,
  unknown: SEATED,
};
export const poseOf = (look: Look): Pose => POSES[look];

const LISTENING: Pose = { ...SEATED, lean: 0.06, nod: 0.02, armL: 0.72, armR: 0.72 };
const SPEAKING: Pose = { ...LISTENING, nod: -0.02, bendL: 1.25, armR: 0.8, bendR: 1.4, sideR: 0.2 };
/** Sunk into a sofa, with the head up to the film. */
const WATCHING: Pose = {
  ...SEATED,
  hips: 0.5,
  lean: -0.2,
  nod: 0.02,
  armL: 0.35,
  bendL: 0.95,
  armR: 0.35,
  bendR: 0.95,
};
/** With a cup in the right hand. */
const WITH_CUP: Pose = { ...STANDING, armR: 0.5, bendR: 1.55, sideR: 0, armL: 0.1 };
export const speakPose = (stands: boolean): Pose =>
  stands ? { ...SPEAKING, ...legsOf(STANDING) } : SPEAKING;
const legsOf = ({ hips, legL, kneeL, legR, kneeR }: Pose) => ({ hips, legL, kneeL, legR, kneeR });

/** How somebody is there who is not at a desk. */
export function spotPose({ room, stands }: Spot, look: Look): Pose {
  if (room === 'cafe') return WITH_CUP;
  if (room === 'mission') return stands ? STANDING : LISTENING;
  // With the hands behind the head, like everyone whose work is done.
  return look === 'done' ? { ...POSES.done, ...legsOf(WATCHING) } : WATCHING;
}
/** A sip of coffee, or a look at the neighbour. `t` runs from 0 to `FIDGET_SECONDS`. */
export function breakPose(spot: Spot, look: Look, t: number, seed: number): Pose {
  const pose = spotPose(spot, look);
  if (spot.room !== 'cafe') return fidgetPose(pose, t, seed);
  const up = Math.min(1, Math.sin((t / FIDGET_SECONDS) * Math.PI) * 1.6);
  return {
    ...pose,
    armR: pose.armR + 0.45 * up,
    bendR: pose.bendR + 0.55 * up,
    sideR: pose.sideR - 0.22 * up,
    nod: pose.nod - 0.12 * up,
  };
}

/** Movement on top of a pose. `t` is in seconds, `seed` keeps characters out of step. */
export function livePose(look: Look, t: number, seed: number): Partial<Pose> {
  const s = t + seed * 7;
  if (look === 'working' || look === 'tool') {
    const { bendL, bendR, nod } = TYPING;
    return {
      bendL: bendL + Math.sin(s * 15) * 0.07 * (Math.sin(s * 1.9) > -0.5 ? 1 : 0.1),
      bendR: bendR + Math.sin(s * 13 + 1.7) * 0.07 * (Math.sin(s * 1.4 + 2) > -0.5 ? 1 : 0.1),
      nod: nod + Math.sin(s * 0.9) * 0.025,
      turn: Math.sin(s * 0.5) * 0.1,
    };
  }
  if (look === 'thinking') return { nod: 0.12 + Math.sin(s * 1.3) * 0.05 };
  if (look === 'talking')
    return {
      armR: 0.8 + Math.sin(s * 4.2) * 0.16,
      bendR: 1.4 + Math.sin(s * 5.1 + 1) * 0.2,
      bendL: 1.25 + Math.sin(s * 3.3) * 0.14,
      nod: -0.02 + Math.sin(s * 5.4) * 0.05,
    };
  return {};
}
/** These move for as long as they last. Everybody else sits still once the pose is reached. */
export const isLively = (look: Look) =>
  look === 'working' || look === 'tool' || look === 'thinking' || look === 'talking';

/** Both arms up, for a moment. `t` is the time since the work was completed. */
export const CHEER_SECONDS = 2.2;
export function cheerPose(t: number): Pose {
  const beat = Math.sin(t * 9) * 0.16;
  return {
    ...SEATED,
    hips: 0.55 + Math.abs(Math.sin(t * 4.5)) * 0.03,
    lean: -0.08,
    nod: -0.2,
    armL: 2.7 + beat,
    sideL: 0.38,
    bendL: 0.35,
    armR: 2.7 - beat,
    sideR: 0.38,
    bendR: 0.35,
  };
}
/** What people do now and then when they have nothing to do. It never looks like work. */
export const FIDGET_SECONDS = 2.6;
export const fidgetPose = (pose: Pose, t: number, seed: number): Pose => {
  const there = Math.sin((t / FIDGET_SECONDS) * Math.PI);
  const side = seed > 0.5 ? 1 : -1;
  return {
    ...pose,
    turn: pose.turn + side * 0.6 * there,
    nod: pose.nod - 0.08 * there,
    lean: pose.lean - 0.05 * there,
  };
};

/** `gait` is the distance walked so far, so the feet never slide. */
export function walkPose(gait: number): Pose {
  const swing = Math.sin(gait * 4.4);
  return {
    ...STANDING,
    hips: 0.86 - Math.abs(swing) * 0.025,
    lean: 0.07,
    legL: swing * 0.52,
    legR: -swing * 0.52,
    kneeL: Math.max(0, -Math.cos(gait * 4.4)) * 0.75,
    kneeR: Math.max(0, Math.cos(gait * 4.4)) * 0.75,
    armL: -swing * 0.42,
    armR: swing * 0.42,
    bendL: 0.4,
    bendR: 0.4,
  };
}
export const standPose = (): Pose => ({ ...STANDING, armR: 0.85, bendR: 0.9 });

/** The parts that are drawn. Left and right share a shape. */
export const PARTS = [
  'head',
  'visor',
  'neck',
  'torso',
  'badge',
  'pelvis',
  'upperArmL',
  'upperArmR',
  'foreArmL',
  'foreArmR',
  'handL',
  'handR',
  'thighL',
  'thighR',
  'shinL',
  'shinR',
  'shoeL',
  'shoeR',
] as const;
export type Part = (typeof PARTS)[number];

/** A skeleton. It is not part of the picture: its positions are copied to the drawn shapes. */
export class Rig {
  readonly root = new Object3D();
  readonly parts: Record<Part, Object3D>;
  private readonly hips = joint(this.root);
  private readonly spine = joint(this.hips);
  private readonly head = joint(this.spine, 0, 0.55, 0.01);
  private readonly shoulderL = joint(this.spine, 0.215, 0.47);
  private readonly shoulderR = joint(this.spine, -0.215, 0.47);
  private readonly elbowL = joint(this.shoulderL, 0, -0.27);
  private readonly elbowR = joint(this.shoulderR, 0, -0.27);
  private readonly hipL = joint(this.hips, 0.095, -0.02);
  private readonly hipR = joint(this.hips, -0.095, -0.02);
  private readonly kneeL = joint(this.hipL, 0, -0.4);
  private readonly kneeR = joint(this.hipR, 0, -0.4);

  constructor() {
    this.parts = {
      head: joint(this.head, 0, 0.19),
      visor: joint(this.head, 0, 0.2, 0.05),
      neck: joint(this.head, 0, 0.02),
      torso: joint(this.spine, 0, 0.27),
      badge: joint(this.spine, 0, 0.37, 0.142),
      pelvis: joint(this.hips, 0, 0.02),
      upperArmL: joint(this.shoulderL, 0, -0.13),
      upperArmR: joint(this.shoulderR, 0, -0.13),
      foreArmL: joint(this.elbowL, 0, -0.12),
      foreArmR: joint(this.elbowR, 0, -0.12),
      handL: joint(this.elbowL, 0, -0.27),
      handR: joint(this.elbowR, 0, -0.27),
      thighL: joint(this.hipL, 0, -0.19),
      thighR: joint(this.hipR, 0, -0.19),
      shinL: joint(this.kneeL, 0, -0.19),
      shinR: joint(this.kneeR, 0, -0.19),
      shoeL: joint(this.kneeL, 0, -0.39, 0.045),
      shoeR: joint(this.kneeR, 0, -0.39, 0.045),
    };
  }

  apply(pose: Pose, x: number, z: number, facing: number) {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = facing;
    this.hips.position.y = pose.hips;
    this.spine.rotation.x = pose.lean;
    this.head.rotation.set(pose.nod, pose.turn, 0);
    this.shoulderL.rotation.set(-pose.armL, 0, pose.sideL);
    this.shoulderR.rotation.set(-pose.armR, 0, -pose.sideR);
    this.elbowL.rotation.x = -pose.bendL;
    this.elbowR.rotation.x = -pose.bendR;
    this.hipL.rotation.x = -pose.legL;
    this.hipR.rotation.x = -pose.legR;
    this.kneeL.rotation.x = pose.kneeL;
    this.kneeR.rotation.x = pose.kneeR;
    this.root.updateMatrixWorld(true);
  }
}

function joint(parent: Object3D, x = 0, y = 0, z = 0) {
  const object = new Object3D();
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}
