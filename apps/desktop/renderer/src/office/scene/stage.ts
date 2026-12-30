import { Color, Vector3 } from 'three';
import { USER_ID } from '@missionglass/event-protocol/core';
import type { MissionStatus } from '@missionglass/mission-model';
import type { CrewMember } from '../crew';
import type { Cue } from '../cues';
import {
  chairOf,
  commandSeat,
  CORRIDOR,
  walkBetween,
  walkHome,
  type Desk,
  type Floor,
  type Point,
  type Room,
  type Seating,
} from '../floor';
import { moodOf, moodOfMission, type Look, type Mood } from '../look';
import { outfitOf, suitOf, type Outfit } from '../suits';
import {
  CHEER_SECONDS,
  cheerPose,
  FIDGET_SECONDS,
  fidgetPose,
  isLively,
  JOINTS,
  livePose,
  poseOf,
  Rig,
  standPose,
  walkPose,
  type Pose,
} from './rig';

interface Walk {
  path: Point[];
  /** How far along the path, and how long the path is. */
  gone: number;
  length: number;
  /** Seconds left at the other desk before going back. */
  stay: number;
  back: boolean;
}

/** One character as it is drawn. It follows from a crew member and changes nothing about it. */
export interface Body {
  id: string;
  look: Look;
  outfit: Outfit;
  lastEventAt: string | null;
  /** null for the person, who sits in the mission room. */
  desk: Desk | null;
  seat: Point;
  rig: Rig;
  pose: Pose;
  x: number;
  z: number;
  facing: number;
  /** Where it looks from its seat. */
  front: number;
  walk: Walk | null;
  /** Holds what it hands over. */
  carries: boolean;
  seed: number;
  /** When something was last heard from it, on the clock of the stage. */
  heardAt: number;
  /** When it was seen to complete its work, or when it began to look around. */
  cheersAt: number;
  fidgetsAt: number;
  /** Turned to whoever it is talking to. */
  gaze: { angle: number; until: number } | null;
  settled: boolean;
}
export interface Flight {
  id: string;
  from: Vector3;
  to: Vector3;
  color: string;
  /** From 0 to 1. */
  progress: number;
}
/** The light of one room. */
export interface RoomLight {
  mood: Mood;
  color: Color;
  /** From 0, dark, to 1. */
  level: number;
  /** From 0 to 1: how much the warning lamp shines. */
  alarm: number;
  /** Runs only while somebody works in the room, and with it everything that moves there. */
  clock: number;
  aim: { color: Color; level: number; alarm: number };
}

/** How much moves: nothing, only people at their desks, or something across the room. */
export type Pace = 'still' | 'calm' | 'lively';

const WALK_SPEED = 3.4;
const FLIGHT_SECONDS = 1.3;
const STAY_SECONDS = 0.9;
/** After this long, a message is no longer news. */
const TALK_SECONDS = 5;
const GAZE_SECONDS = 2;
const MOST_FLIGHTS = 24;
/** Whoever arrives together comes in one after another, this many metres apart. */
const QUEUE_GAP = 1.1;
const LONGEST_QUEUE = 6;
const LEVELS: Record<Mood, number> = { off: 0.16, active: 1, done: 0.55, alarm: 0.85 };
const DONE = new Color('#5fd08a');
const ALARM = new Color('#ff3d38');

/**
 * What moves in the office. It is told about agents and about messages, and never the other way
 * round: nothing here can change what the app says about an agent.
 */
export class Stage {
  readonly bodies = new Map<string, Body>();
  readonly lights = new Map<Room['id'], RoomLight>();
  /** The person. Not an agent, so it is not counted and does nothing by itself. */
  commander: Body | null = null;
  flights: Flight[] = [];
  pace: Pace = 'still';
  time = 0;
  /** Goes up whenever agents came, went or changed. */
  version = 0;
  private still = false;
  private offline = false;
  private floor: Floor | null = null;
  private listeners = new Set<() => void>();

  /** Told when something begins to move, because no picture is drawn while nothing does. */
  readonly onWake = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getVersion = () => this.version;

  /**
   * `still`: the person asked for less motion, so everyone is where they belong at once.
   * `offline`: without a connection nobody knows whether agents still work, so nobody seems to.
   */
  limit({ still, offline }: { still: boolean; offline: boolean }) {
    this.still = still;
    this.offline = offline;
    if (still) this.calmDown();
    this.wake();
  }
  wake() {
    this.pace = 'lively';
    for (const listener of this.listeners) listener();
  }

  /** Puts everyone where they belong. Only a new agent and one with a new room have to walk. */
  arrange(
    members: readonly CrewMember[],
    floor: Floor,
    seating: Seating,
    mission: MissionStatus | null,
  ) {
    const opening = this.floor === null;
    const isRebuilt = this.floor !== null && hasMoved(this.floor, floor);
    this.floor = floor;
    const present = new Set<string>();
    let arrivals = 0;
    for (const member of members) {
      const place = seating.get(member.id);
      const desk = place && floor.desks.find((d) => d.room === place.room && d.slot === place.slot);
      if (!desk) continue;
      present.add(member.id);
      const body = this.bodies.get(member.id);
      if (!body || (body.look === 'absent' && member.look !== 'absent')) {
        this.bodies.set(member.id, this.enter(member, desk, opening ? null : arrivals++));
        continue;
      }
      if (body.look !== member.look || body.lastEventAt !== member.lastEventAt)
        body.heardAt = this.time;
      if (body.look !== member.look && member.look === 'done') body.cheersAt = this.time;
      const before = body.desk!;
      Object.assign(body, {
        look: member.look,
        outfit: suitOf(member),
        lastEventAt: member.lastEventAt,
        desk,
        seat: chairOf(desk),
        settled: false,
      });
      if (before.room !== desk.room && !this.still && isAtWork(member)) {
        const old = floor.desks.find((d) => d.room === before.room && d.slot === before.slot);
        const from = old ? walkBetween(floor, old, desk).slice(0, 4) : [floor.entrance];
        this.send(body, [...from, ...walkHome(floor, from.at(-1)!, desk).slice(1)], false);
      } else if (isRebuilt && body.walk) {
        // The way leads through walls now. Only the corridor is where it was.
        const isOutside = Math.abs(body.z - floor.corridor) < CORRIDOR / 2;
        if (isOutside) this.send(body, walkHome(floor, { x: body.x, z: body.z }, desk), false);
        else this.sitDown(body);
      } else if (before.x !== desk.x || before.z !== desk.z) this.sitDown(body);
    }
    for (const id of this.bodies.keys()) if (!present.has(id)) this.bodies.delete(id);

    this.commander ??= this.make(USER_ID, 'resting', outfitOf('commander', ''), null, {
      x: 0,
      z: 0,
    });
    // From the head of the table, along it.
    Object.assign(this.commander, { seat: commandSeat(floor), front: Math.PI / 2 });
    this.sitDown(this.commander);
    this.light(members, floor, mission, opening);
    if (this.still) this.calmDown();
    this.version++;
    this.wake();
  }

  private light(
    members: readonly CrewMember[],
    floor: Floor,
    mission: MissionStatus | null,
    atOnce: boolean,
  ) {
    // The light of a room that is gone would keep the picture moving.
    for (const id of this.lights.keys())
      if (!floor.rooms.some((room) => room.id === id)) this.lights.delete(id);
    for (const room of floor.rooms) {
      const here = members.filter((m) => m.assignment.room === room.id);
      const mood = room.id === 'mission' ? moodOfMission(mission) : moodOf(here.map((m) => m.look));
      // Open desks have no colour of their own. They take that of whoever works there.
      const guest = room.id === 'open' && here.find((m) => moodOf([m.look]) === 'active');
      const own = new Color(guest ? suitOf(guest).glow : room.color);
      const color =
        mood === 'alarm' ? own.lerp(ALARM, 0.94) : mood === 'done' ? own.lerp(DONE, 0.6) : own;
      const calls =
        room.id === 'mission' ? members.some((m) => m.look === 'blocked') : mood === 'alarm';
      const aim = { color, level: LEVELS[mood], alarm: calls ? 1 : 0 };
      const known = this.lights.get(room.id);
      if (known && !atOnce) Object.assign(known, { mood, aim });
      else
        this.lights.set(room.id, {
          mood,
          color: color.clone(),
          // In a new room, the light goes on.
          level: atOnce ? aim.level : 0,
          alarm: atOnce ? aim.alarm : 0,
          clock: 0,
          aim,
        });
    }
  }

  /** Shows something that has just been sent. */
  play(cue: Cue) {
    if (this.still || !this.floor) return;
    const from = this.find(cue.from);
    const to = this.find(cue.to);
    if (!from || !to || from === to) return;
    if (cue.kind === 'handoff' && from.desk && to.desk && !from.walk) {
      this.send(from, walkBetween(this.floor, from.desk, to.desk), true);
      from.carries = true;
    } else {
      const chest = (body: Body) => new Vector3(body.x, body.walk ? 1.25 : 1.15, body.z);
      this.flights = [
        ...this.flights,
        {
          id: cue.id,
          from: chest(from),
          to: chest(to),
          color: from.outfit.glow,
          progress: 0,
        },
      ].slice(-MOST_FLIGHTS);
    }
    for (const [one, other] of [
      [from, to],
      [to, from],
    ] as const)
      one.gaze = {
        angle: Math.atan2(other.x - one.x, other.z - one.z),
        until: this.time + GAZE_SECONDS,
      };
    this.wake();
  }

  /** Somebody who has nothing to do looks around, so that an idle office is not a photograph. */
  fidget() {
    if (this.still || this.offline) return;
    const free = [...this.bodies.values()].filter(
      ({ look, walk }) => !walk && (look === 'resting' || look === 'waiting' || look === 'done'),
    );
    const body = free[Math.floor(Math.random() * free.length)];
    if (!body) return;
    body.fidgetsAt = this.time;
    body.settled = false;
    this.wake();
  }

  /** Ends every movement where it would have ended. */
  calmDown() {
    this.flights = [];
    for (const body of this.everybody()) {
      this.sitDown(body);
      body.gaze = null;
      body.cheersAt = body.fidgetsAt = -Infinity;
      body.pose = { ...poseOf(body.look) };
    }
    for (const light of this.lights.values()) {
      light.color.copy(light.aim.color);
      Object.assign(light, { level: light.aim.level, alarm: light.aim.alarm });
    }
  }

  find(id: string): Body | undefined {
    return id === USER_ID ? (this.commander ?? undefined) : this.bodies.get(id);
  }
  everybody(): Body[] {
    return this.commander ? [...this.bodies.values(), this.commander] : [...this.bodies.values()];
  }

  step(seconds: number) {
    this.time += seconds;
    let pace: Pace = 'still';
    const atLeast = (next: Pace) => {
      if (next === 'lively' || pace === 'still') pace = next;
    };
    for (const flight of this.flights) flight.progress += seconds / FLIGHT_SECONDS;
    // The trail arrives a little later than the message.
    this.flights = this.flights.filter((flight) => flight.progress < 1.3);
    if (this.flights.length > 0) atLeast('lively');

    for (const light of this.lights.values()) {
      const { aim } = light;
      const reach = 1 - Math.exp(-seconds * 3.2);
      const left = Math.abs(aim.level - light.level) + Math.abs(aim.alarm - light.alarm);
      light.level += (aim.level - light.level) * reach;
      light.alarm += (aim.alarm - light.alarm) * reach;
      light.color.lerp(aim.color, reach);
      if (light.mood === 'active' && !this.still && !this.offline) {
        light.clock += seconds;
        atLeast('calm');
      }
      if (left > 0.01) atLeast('calm');
    }

    for (const body of this.everybody()) {
      const lively = this.isLively(body);
      if (body.gaze && body.gaze.until < this.time) body.gaze = null;
      const busy = body.gaze !== null || this.cheers(body);
      const fidgets = this.fidgets(body);
      if (body.settled && !lively && !body.walk && !busy && !fidgets) continue;
      if (body.walk) this.advance(body, body.walk, seconds);
      const target = this.targetOf(body, lively);
      const reach = this.still ? 1 : 1 - Math.exp(-seconds * (body.walk ? 14 : 8));
      let left = 0;
      for (const name of JOINTS) {
        const gap = target[name] - body.pose[name];
        body.pose[name] += gap * reach;
        left = Math.max(left, Math.abs(gap * (1 - reach)));
      }
      if (!body.walk) {
        // Nobody turns their back to the desk for a message.
        const turn = body.gaze ? wrap(body.gaze.angle - body.front) : 0;
        const aim = body.front + Math.max(-0.7, Math.min(0.7, turn));
        body.facing += wrap(aim - body.facing) * (this.still ? 1 : 1 - Math.exp(-seconds * 6));
        left = Math.max(left, Math.abs(wrap(aim - body.facing)));
      }
      body.rig.apply(body.pose, body.x, body.z, body.facing);
      body.settled = left < 0.004;
      if (body.walk || busy || (!body.settled && !lively && !fidgets)) atLeast('lively');
      else if (lively || fidgets) atLeast('calm');
    }
    this.pace = pace;
  }

  private cheers = (body: Body) =>
    body.look === 'done' && this.time - body.cheersAt < CHEER_SECONDS;
  private fidgets = (body: Body) => this.time - body.fidgetsAt < FIDGET_SECONDS;

  private isLively({ look, heardAt }: Body) {
    if (this.still || this.offline || !isLively(look)) return false;
    return look !== 'talking' || this.time - heardAt < TALK_SECONDS;
  }

  private targetOf(body: Body, lively: boolean): Pose {
    const { walk, look, seed } = body;
    if (walk) return walk.gone < walk.length ? walkPose(walk.gone) : standPose();
    if (this.cheers(body)) return cheerPose(this.time - body.cheersAt);
    const pose = poseOf(look);
    if (lively) return { ...pose, ...livePose(look, this.time, seed) };
    return this.fidgets(body) ? fidgetPose(pose, this.time - body.fidgetsAt, seed) : pose;
  }

  private make(id: string, look: Look, outfit: Outfit, desk: Desk | null, seat: Point): Body {
    return {
      id,
      look,
      outfit,
      lastEventAt: null,
      desk,
      seat,
      rig: new Rig(),
      pose: { ...poseOf(look) },
      ...seat,
      facing: 0,
      front: 0,
      walk: null,
      carries: false,
      seed: seedOf(id),
      heardAt: this.time,
      cheersAt: -Infinity,
      fidgetsAt: -Infinity,
      gaze: null,
      settled: false,
    };
  }

  /** `place`: how many others arrive at the same moment and are ahead. null: was here already. */
  private enter(member: CrewMember, desk: Desk, place: number | null): Body {
    const body = this.make(member.id, member.look, suitOf(member), desk, chairOf(desk));
    body.lastEventAt = member.lastEventAt;
    if (place !== null && !this.still && isAtWork(member) && this.floor) {
      body.pose = walkPose(0);
      this.send(body, walkHome(this.floor, this.floor.entrance, desk), false);
      body.walk!.gone = -Math.min(place, LONGEST_QUEUE) * QUEUE_GAP;
    }
    return body;
  }

  private send(body: Body, path: Point[], comesBack: boolean) {
    body.walk = {
      path,
      gone: 0,
      length: lengthOf(path),
      stay: comesBack ? STAY_SECONDS : 0,
      back: !comesBack,
    };
    body.settled = false;
    ({ x: body.x, z: body.z } = path[0]!);
  }

  private sitDown(body: Body) {
    Object.assign(body, body.seat, { walk: null, carries: false, settled: false });
    if (this.still || !body.desk) body.facing = body.front;
  }

  private advance(body: Body, walk: Walk, seconds: number) {
    const turn = 1 - Math.exp(-seconds * 12);
    if (walk.gone >= walk.length) {
      if (walk.back) return this.sitDown(body);
      walk.stay -= seconds;
      // The colleague sits on the left.
      body.facing += wrap(-Math.PI / 2 - body.facing) * turn;
      if (walk.stay > 0) return;
      body.carries = false;
      const path = walk.path.toReversed();
      body.walk = { path, gone: 0, length: walk.length, stay: 0, back: true };
      return;
    }
    // Whoever has work again does not stroll.
    const speed = isLively(body.look) && walk.back ? WALK_SPEED * 1.8 : WALK_SPEED;
    walk.gone = Math.min(walk.length, walk.gone + seconds * speed);
    const { x, z, heading } = pointAt(walk.path, walk.gone);
    body.x = x;
    body.z = z;
    body.facing += wrap(heading - body.facing) * turn;
  }
}

/** Nobody walks who has nothing to do here: an agent of an old mission is where it belongs at once. */
const isAtWork = (member: CrewMember) =>
  member.look !== 'absent' && member.missionStatus === 'running';

/** Whether a desk that both plans have is somewhere else now, or is gone. */
const hasMoved = (before: Floor, after: Floor) =>
  before.desks.some(({ room, slot, x, z }) => {
    const desk = after.desks.find((d) => d.room === room && d.slot === slot);
    return desk?.x !== x || desk.z !== z;
  });

export const lengthOf = (path: readonly Point[]) =>
  path.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - path[i - 1]!.x, p.z - path[i - 1]!.z)),
    0,
  );

export function pointAt(path: readonly Point[], distance: number): Point & { heading: number } {
  let left = distance;
  let heading = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length === 0) continue;
    heading = Math.atan2(b.x - a.x, b.z - a.z);
    if (left <= length) {
      const part = left / length;
      return { x: a.x + (b.x - a.x) * part, z: a.z + (b.z - a.z) * part, heading };
    }
    left -= length;
  }
  return { ...path.at(-1)!, heading };
}

/** The shortest way to turn by this angle. */
function wrap(angle: number) {
  const turn = angle % (Math.PI * 2);
  if (turn > Math.PI) return turn - Math.PI * 2;
  return turn < -Math.PI ? turn + Math.PI * 2 : turn;
}

/** A number between 0 and 1 that is always the same for the same agent. */
export function seedOf(id: string) {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619) >>> 0;
  return hash / 2 ** 32;
}
