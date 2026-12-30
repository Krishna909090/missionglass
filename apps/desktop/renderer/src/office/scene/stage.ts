import { Color, Vector3 } from 'three';
import { USER_ID } from '@missionglass/event-protocol/core';
import type { MissionStatus } from '@missionglass/mission-model';
import type { CrewMember } from '../crew';
import type { Cue } from '../cues';
import {
  breakSpots,
  chairOf,
  commandSeat,
  CORRIDOR,
  tableSpots,
  walkBetween,
  wayFrom,
  walkHome,
  walkTo,
  type Desk,
  type Floor,
  type Point,
  type Room,
  type Seating,
  type Spot,
} from '../floor';
import { isFree, moodOf, moodOfMission, type Look, type Mood } from '../look';
import { outfitOf, suitOf, type Outfit } from '../suits';
import {
  breakPose,
  CHEER_SECONDS,
  cheerPose,
  FIDGET_SECONDS,
  fidgetPose,
  isLively,
  JOINTS,
  livePose,
  poseOf,
  Rig,
  speakPose,
  spotPose,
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
  /** From the desk to a break, so whoever gets work on the way can turn round. */
  strolls: boolean;
}

/** One character as it is drawn. It follows from a crew member and changes nothing about it. */
export interface Body {
  id: string;
  look: Look;
  outfit: Outfit;
  lastEventAt: string | null;
  /** null for the person, who sits in the mission room. */
  desk: Desk | null;
  /** The place away from the desk where it is, or to which it is on its way. */
  spot: Spot | null;
  seat: Point;
  rig: Rig;
  pose: Pose;
  x: number;
  z: number;
  facing: number;
  /** Where it looks from its seat. */
  front: number;
  walk: Walk | null;
  /** A mission begins for it, so it goes to the table in the mission room. */
  called: boolean;
  /** When it sat down, when it leaves the table, and since when it has had nothing to do. */
  arrivedAt: number;
  leavesAt: number;
  freeAt: number;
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
/** How long a meeting goes on once everyone is there, and how long it can take in all. */
const MEETING_SECONDS = 4;
const LONGEST_MEETING = 10;
const TURN_SECONDS = 1.3;
/** Those who sit at one table leave it one after another. */
const LEAVE_GAP = 0.45;
/** Nobody gets up for a break that may be over at once. */
const BREAK_AFTER = 2.5;
/** After this long the film stops until somebody moves, so that a resting office costs nothing. */
const FILM_SECONDS = 120;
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
  private tables: Spot[] = [];
  private breaks: Spot[] = [];
  /** The missions in which each agent is at work, so that it is called to the table once for each. */
  private met = new Map<string, Set<string>>();
  /** Since when somebody sits at the table, and who speaks. */
  private metAt: number | null = null;
  private speaker: Body | null = null;
  private filmUntil = -Infinity;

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

  /**
   * Puts everyone where they belong. Only those have to walk who are new, have a new room, or begin a
   * mission: they meet at the table in the mission room first.
   */
  arrange(
    members: readonly CrewMember[],
    floor: Floor,
    seating: Seating,
    mission: MissionStatus | null,
  ) {
    const opening = this.floor === null;
    const isRebuilt = this.floor !== null && hasMoved(this.floor, floor);
    if (this.floor !== floor) [this.tables, this.breaks] = [tableSpots(floor), breakSpots(floor)];
    this.floor = floor;
    const present = new Set<string>();
    let arrivals = 0;
    for (const member of members) {
      const place = seating.get(member.id);
      const desk = place && floor.desks.find((d) => d.room === place.room && d.slot === place.slot);
      if (!desk) continue;
      present.add(member.id);
      const begins = this.begins(member);
      const body = this.bodies.get(member.id);
      if (!body || (body.look === 'absent' && member.look !== 'absent')) {
        this.bodies.set(member.id, this.enter(member, desk, opening ? null : arrivals++));
        continue;
      }
      if (body.look !== member.look || body.lastEventAt !== member.lastEventAt)
        body.heardAt = this.time;
      if (body.look !== member.look && member.look === 'done') body.cheersAt = this.time;
      if (!isFree(body.look) && isFree(member.look)) body.freeAt = this.time;
      if (begins && !this.still) body.called = true;
      const before = body.desk!;
      Object.assign(body, {
        look: member.look,
        outfit: suitOf(member),
        lastEventAt: member.lastEventAt,
        desk,
        seat: body.spot ?? chairOf(desk),
        settled: false,
      });
      // From the table or a break, the way leads to the new desk in any case.
      if (body.spot) continue;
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
    for (const id of this.bodies.keys())
      if (!present.has(id)) {
        this.bodies.delete(id);
        this.met.delete(id);
      }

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
      const inUse = this.isInUse(room.id);
      // Open desks have no colour of their own. They take that of whoever works there.
      const guest = room.id === 'open' && here.find((m) => moodOf([m.look]) === 'active');
      const own = new Color(guest ? suitOf(guest).glow : room.color);
      const color =
        mood === 'alarm' ? own.lerp(ALARM, 0.94) : mood === 'done' ? own.lerp(DONE, 0.6) : own;
      const calls =
        room.id === 'mission' ? members.some((m) => m.look === 'blocked') : mood === 'alarm';
      const level = inUse ? LEVELS.active : LEVELS[mood];
      const aim = { color, level, alarm: calls ? 1 : 0 };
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
    const isAtDesk = from.desk !== null && from.spot === null && from.walk === null;
    if (cue.kind === 'handoff' && isAtDesk && to.desk && to.spot?.room !== 'mission') {
      this.send(from, walkBetween(this.floor, from.desk!, to.desk), true);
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
      ({ look, walk, spot }) =>
        !walk && spot?.room !== 'mission' && (isFree(look) || look === 'waiting'),
    );
    const body = free[Math.floor(Math.random() * free.length)];
    if (!body) return;
    body.fidgetsAt = this.time;
    body.settled = false;
    // Together with whoever moves, the film goes on for a moment.
    if (body.spot) this.filmUntil = Math.max(this.filmUntil, this.time + FIDGET_SECONDS);
    this.wake();
  }

  /** Ends every movement where it would have ended. */
  calmDown() {
    this.flights = [];
    this.speaker = this.metAt = null;
    for (const body of this.everybody()) {
      if (body.desk) this.take(body, this.breakFor(body));
      body.called = false;
      this.sitDown(body);
      body.gaze = null;
      body.cheersAt = body.fidgetsAt = -Infinity;
      body.pose = { ...restingPose(body) };
    }
    for (const [id, light] of this.lights) {
      if (isBreakRoom(id)) light.aim.level = this.isInUse(id) ? LEVELS.active : LEVELS.off;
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

    this.meet();
    for (const [id, light] of this.lights) {
      const { aim } = light;
      const inUse = this.isInUse(id);
      if (isBreakRoom(id)) aim.level = inUse ? LEVELS.active : LEVELS.off;
      const reach = 1 - Math.exp(-seconds * 3.2);
      const left = Math.abs(aim.level - light.level) + Math.abs(aim.alarm - light.alarm);
      light.level += (aim.level - light.level) * reach;
      light.alarm += (aim.alarm - light.alarm) * reach;
      light.color.lerp(aim.color, reach);
      const runs = light.mood === 'active' || (inUse && this.time < this.filmUntil);
      if (runs && !this.still && !this.offline) {
        light.clock += seconds;
        atLeast('calm');
      }
      if (left > 0.01) atLeast('calm');
    }

    for (const body of this.everybody()) {
      if (this.follow(body)) atLeast('calm');
      const lively = this.isLively(body);
      if (body.gaze && body.gaze.until < this.time) body.gaze = null;
      const busy = body.gaze !== null || this.speaker === body || this.cheers(body);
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
    body.look === 'done' && !body.spot && this.time - body.cheersAt < CHEER_SECONDS;
  private fidgets = (body: Body) => this.time - body.fidgetsAt < FIDGET_SECONDS;

  private isLively({ look, heardAt }: Body) {
    if (this.still || this.offline || !isLively(look)) return false;
    return look !== 'talking' || this.time - heardAt < TALK_SECONDS;
  }

  private targetOf(body: Body, lively: boolean): Pose {
    const { walk, look, seed, spot } = body;
    if (walk) return walk.gone < walk.length ? walkPose(walk.gone) : standPose();
    if (this.speaker === body)
      return { ...speakPose(spot?.stands ?? false), ...livePose('talking', this.time, seed) };
    if (spot)
      return this.fidgets(body)
        ? breakPose(spot, look, this.time - body.fidgetsAt, seed)
        : spotPose(spot, look);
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
      spot: null,
      seat,
      rig: new Rig(),
      pose: { ...poseOf(look) },
      ...seat,
      facing: 0,
      front: 0,
      walk: null,
      called: false,
      arrivedAt: this.time,
      leavesAt: Infinity,
      freeAt: this.time,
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
      const table = this.firstFree(this.tables);
      this.take(body, table);
      this.send(body, walkTo(this.floor, [this.floor.entrance], table ?? desk), false);
      body.walk!.gone = -Math.min(place, LONGEST_QUEUE) * QUEUE_GAP;
    } else {
      this.take(body, this.breakFor(body));
      this.sitDown(body);
      body.facing = body.front;
      body.pose = { ...restingPose(body) };
    }
    return body;
  }

  /** Whether an agent goes to work in a mission in which it was not at work before. */
  private begins(member: CrewMember): boolean {
    const { id, missionId } = member;
    const known = this.met.get(id) ?? new Set();
    this.met.set(id, known);
    if (missionId === null) return false;
    if (!isAtWork(member)) known.delete(missionId);
    else if (!known.has(missionId)) return Boolean(known.add(missionId));
    return false;
  }

  private firstFree(spots: readonly Spot[]): Spot | null {
    const taken = [...this.bodies.values()].flatMap(({ spot }) => spot ?? []);
    return spots.find((s) => !taken.some((t) => t.x === s.x && t.z === s.z)) ?? null;
  }
  /** Where somebody spends the time who has nothing to do. When it is full there, at the desk. */
  private breakFor({ look, seed, spot }: Body): Spot | null {
    if (!isFree(look)) return null;
    if (spot && spot.room !== 'mission') return spot;
    const liked = seed < 0.5 ? 'cinema' : 'cafe';
    const isLiked = (s: Spot) => s.room === liked;
    return (
      this.firstFree(this.breaks.filter(isLiked)) ??
      this.firstFree(this.breaks.filter((s) => !isLiked(s)))
    );
  }
  private isInUse = (id: Room['id']) =>
    isBreakRoom(id) &&
    [...this.bodies.values()].some((body) => body.spot?.room === id && !body.walk);

  /** From now on this is the place of somebody, who still has to get there. */
  private take(body: Body, spot: Spot | null) {
    if (body.desk) body.seat = spot ?? chairOf(body.desk);
    Object.assign(body, { spot, front: spot?.front ?? 0, leavesAt: Infinity });
  }
  private go(body: Body, spot: Spot | null) {
    const { floor } = this;
    if (!floor || !body.desk) return;
    const way = wayFrom(floor, body.spot ?? body.desk);
    const strolls = body.spot === null && spot !== null && spot.room !== 'mission';
    this.take(body, spot);
    this.send(body, walkTo(floor, way, spot ?? body.desk), false);
    body.walk!.strolls = strolls;
    this.version++;
    this.wake();
  }

  /**
   * Sends somebody to where they belong by now: to the table when a mission begins, to their desk when
   * there is work, and to the cafeteria or the cinema when there is none. Says whether they will leave
   * in a moment.
   */
  private follow(body: Body): boolean {
    const { desk, spot, look, walk } = body;
    if (!desk || look === 'absent' || this.still || this.offline) return false;
    if (walk) {
      if (walk.strolls && !isFree(look) && !body.called) {
        this.take(body, null);
        const [path, gone] = [walk.path.toReversed(), walk.length - walk.gone];
        body.walk = { ...walk, path, gone, strolls: false };
      }
      return false;
    }
    if (body.called) {
      body.called = false;
      const table = spot?.room === 'mission' ? null : this.firstFree(this.tables);
      if (table) this.go(body, table);
      if (table) return true;
    }
    const meets = spot?.room === 'mission';
    if (meets && this.time < body.leavesAt) return true;
    if (!isFree(look)) {
      if (spot) this.go(body, null);
      return spot !== null;
    }
    if (spot && !meets) {
      const pause = 5 + body.seed * 5;
      if (this.time < this.filmUntil && this.time - body.fidgetsAt > pause) {
        body.fidgetsAt = this.time;
        body.settled = false;
      }
      return false;
    }
    if (!meets && this.time < body.freeAt + BREAK_AFTER + body.seed) return true;
    const rest = this.breakFor(body);
    if (rest || meets) this.go(body, rest);
    return false;
  }

  /** At the table, the person talks with everyone who has come. Then all of them go to work. */
  private meet() {
    this.speaker = null;
    if (this.still || this.offline) return;
    const here = [...this.bodies.values()].filter(
      ({ spot, leavesAt }) => spot?.room === 'mission' && leavesAt === Infinity,
    );
    const seated = here.filter((body) => !body.walk);
    if (seated.length === 0) return void (this.metAt = null);
    this.metAt ??= this.time;
    const since = this.time - this.metAt;
    const last = Math.max(...seated.map((body) => body.arrivedAt));
    const isComplete = seated.length === here.length && this.time - last >= MEETING_SECONDS;
    if (isComplete || since >= LONGEST_MEETING) {
      // Whoever is next to the door leaves first.
      const place = ({ x, z }: Point) => this.tables.findIndex((s) => s.x === x && s.z === z);
      seated.sort((a, b) => place(b) - place(a));
      seated.forEach((body, i) => (body.leavesAt = this.time + i * LEAVE_GAP));
      this.metAt = null;
      return;
    }
    const turn = Math.floor(since / TURN_SECONDS);
    const partner = seated[(turn >> 1) % seated.length]!;
    const { commander } = this;
    if (!commander) return;
    this.speaker = turn % 2 === 0 ? commander : partner;
    for (const body of [commander, ...seated]) {
      const other =
        body === this.speaker ? (body === commander ? partner : commander) : this.speaker;
      const angle = Math.atan2(other.x - body.x, other.z - body.z);
      body.gaze = { angle, until: this.time + 0.1 };
    }
  }

  private send(body: Body, path: Point[], comesBack: boolean) {
    body.walk = {
      path,
      gone: 0,
      length: lengthOf(path),
      stay: comesBack ? STAY_SECONDS : 0,
      back: !comesBack,
      strolls: false,
    };
    body.settled = false;
    ({ x: body.x, z: body.z } = path[0]!);
  }

  private sitDown(body: Body) {
    const { x, z } = body.seat;
    Object.assign(body, { x, z, walk: null, carries: false, settled: false });
    body.arrivedAt = this.time;
    if (body.spot && body.spot.room !== 'mission')
      this.filmUntil = Math.max(this.filmUntil, this.time + FILM_SECONDS);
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
      body.walk = { ...walk, path, gone: 0, stay: 0, back: true };
      return;
    }
    // Whoever has work again does not stroll.
    const hurries = isLively(body.look) && walk.back && !body.spot;
    const speed = hurries ? WALK_SPEED * 1.8 : WALK_SPEED;
    walk.gone = Math.min(walk.length, walk.gone + seconds * speed);
    const { x, z, heading } = pointAt(walk.path, walk.gone);
    body.x = x;
    body.z = z;
    body.facing += wrap(heading - body.facing) * turn;
  }
}

const isBreakRoom = (id: Room['id']) => id === 'cafe' || id === 'cinema';
/** How somebody is there who does not move. */
const restingPose = ({ spot, look }: Body) => (spot ? spotPose(spot, look) : poseOf(look));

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
