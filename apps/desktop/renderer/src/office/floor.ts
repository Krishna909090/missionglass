import { ROOMS, type RoomId } from './departments';

/** The plan of the office, in metres. x runs along the corridor, z towards the viewer. */
export interface Point {
  x: number;
  z: number;
}
export interface Area {
  left: number;
  right: number;
  back: number;
  front: number;
}
export interface Room extends Area {
  id: RoomId | 'mission';
  name: string;
  color: string;
  /** Which side of the corridor it is on. Its open side faces the corridor. */
  row: 'back' | 'front';
  /** Where people walk inside the room, and pass its door. */
  aisle: number;
}
export interface Desk extends Point {
  room: RoomId;
  slot: number;
}
export interface Floor extends Area {
  rooms: Room[];
  desks: Desk[];
  /** A place without a department, so that the building has no hole in it. */
  lounge: Area | null;
  /** The middle of the corridor. */
  corridor: number;
  entrance: Point;
}

export const MISSION_ROOM = { id: 'mission', name: 'Mission room', color: '#8fd8ff' } as const;

const CELL = { x: 1.95, z: 2.05 };
const AISLE = 1.05;
const SIDE = 0.35;
/** Room for the equipment along the back, and for the sign on the floor in front. */
const BACK = 1.75;
const FRONT = 0.75;
export const CORRIDOR = 2.1;
/** The equipment of a department needs the width of two desks. */
const FEWEST_COLUMNS = 2;
const MISSION_DEPTH = 5.7;

/** As few desks as possible, in a room that is about as wide as it is deep. */
export function gridFor(count: number): { columns: number; rows: number } {
  const columns = Math.max(FEWEST_COLUMNS, Math.ceil(Math.sqrt(count)));
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/** How many desks each room has to have at least. */
export type DesksNeeded = Partial<Record<RoomId, number>>;

/**
 * The departments that get a room: those in which somebody is. A room stays where it is while others
 * are added. A new one takes the place of one that is no longer needed, or else the last one does.
 */
export function chooseRooms(before: readonly RoomId[], needed: DesksNeeded): RoomId[] {
  const added = ROOMS.map(({ id }) => id).filter((id) => needed[id] && !before.includes(id));
  const kept = before.map((id) => (needed[id] ? id : null));
  while (kept.includes(null)) {
    const hole = kept.indexOf(null);
    const next = added.shift() ?? kept.pop();
    if (next && hole < kept.length) kept[hole] = next;
  }
  return [...kept.filter((id) => id !== null), ...added];
}

/**
 * The mission room is always there. The first department is across the corridor from it, and the
 * others follow on the left, in pairs. The door and the corridor never move, so an office that
 * grows does so around people who stay where they are.
 */
export function planFloor(needed: DesksNeeded, order = chooseRooms([], needed)): Floor {
  const cells: (Pick<Room, 'id' | 'name' | 'color' | 'row'> & { column: number })[] = [
    { column: 0, row: 'front', ...MISSION_ROOM },
    ...order.map((id, i) => ({
      column: Math.ceil(i / 2),
      row: i === 0 || i % 2 === 1 ? ('back' as const) : ('front' as const),
      ...ROOMS.find((room) => room.id === id)!,
    })),
  ];
  const desksIn = (id: Room['id']) => (id === 'mission' ? 0 : (needed[id] ?? 0));
  const widths: number[] = [];
  for (const { column, id } of cells)
    widths[column] = Math.max(widths[column] ?? 0, gridFor(desksIn(id)).columns);
  const rowsIn = ({ id, column }: (typeof cells)[number]) =>
    Math.max(1, Math.ceil(desksIn(id) / widths[column]!));
  const depthOf = (row: Room['row']) =>
    Math.max(
      row === 'front' ? MISSION_DEPTH : 0,
      ...cells
        .filter((cell) => cell.row === row)
        .map((cell) => BACK + rowsIn(cell) * CELL.z + FRONT),
    );
  const front = { back: CORRIDOR / 2, front: CORRIDOR / 2 + depthOf('front') };
  const back = { back: -CORRIDOR / 2 - depthOf('back'), front: -CORRIDOR / 2 };
  const sides = widths.map((_, column) => {
    const widthOf = (columns: number) => SIDE + columns * CELL.x + AISLE;
    const right = -widths.slice(0, column).reduce((sum, columns) => sum + widthOf(columns), 0);
    return { left: right - widthOf(widths[column]!), right };
  });

  const desks: Desk[] = [];
  const rooms = cells.map((cell): Room => {
    const { id, name, color, column, row } = cell;
    const { left, right } = sides[column]!;
    const area = { left, right, ...(row === 'back' ? back : front) };
    const columns = widths[column]!;
    if (id !== 'mission')
      for (let slot = 0; slot < columns * rowsIn(cell); slot++)
        desks.push({
          room: id,
          slot,
          x: left + SIDE + ((slot % columns) + 0.5) * CELL.x,
          z: area.back + BACK + (Math.floor(slot / columns) + 0.35) * CELL.z,
        });
    return { id, name, color, row, aisle: right - AISLE / 2, ...area };
  });
  const last = sides.at(-1)!;
  const isEven = order.length > 0 && order.length % 2 === 0;
  return {
    rooms,
    desks,
    lounge: isEven ? { ...last, ...front } : null,
    left: last.left,
    right: 0,
    back: back.back,
    front: front.front,
    corridor: 0,
    entrance: { x: 1.2, z: 0 },
  };
}

/** Which desk each agent has. An agent keeps its desk while others come and go, if the room stays. */
export type Seating = ReadonlyMap<string, { room: RoomId; slot: number }>;

export function seat(
  before: Seating,
  agents: readonly { id: string; room: RoomId }[],
): Map<string, { room: RoomId; slot: number }> {
  const next = new Map<string, { room: RoomId; slot: number }>();
  const taken = new Set<string>();
  const key = (room: RoomId, slot: number) => `${room}/${slot}`;
  /** With fewer people the room gets smaller, and the desks at its end are gone. */
  const desksOf = (room: RoomId) => {
    const { columns, rows } = gridFor(agents.filter((a) => a.room === room).length);
    return columns * rows;
  };
  for (const { id, room } of agents) {
    const had = before.get(id);
    if (had?.room !== room || had.slot >= desksOf(room)) continue;
    next.set(id, had);
    taken.add(key(room, had.slot));
  }
  for (const { id, room } of agents) {
    if (next.has(id)) continue;
    let slot = 0;
    while (taken.has(key(room, slot))) slot++;
    taken.add(key(room, slot));
    next.set(id, { room, slot });
  }
  return next;
}

export function desksNeeded(seating: Seating): DesksNeeded {
  const needed: DesksNeeded = {};
  for (const { room, slot } of seating.values())
    needed[room] = Math.max(needed[room] ?? 0, slot + 1);
  return needed;
}

/** Where an agent sits at its desk, behind the table and facing the viewer. */
export const chairOf = (desk: Desk): Point => ({ x: desk.x, z: desk.z });
/** Where a colleague stands who comes to this desk. */
export const visitorOf = (desk: Desk): Point => ({ x: desk.x + 0.86, z: desk.z + 0.06 });

const roomOf = (floor: Floor, desk: Desk) => floor.rooms.find((room) => room.id === desk.room)!;
/** The free strip behind the chairs of a row. */
const laneOf = (desk: Desk) => desk.z - 0.62;

function wayOut(floor: Floor, desk: Desk, from: Point): Point[] {
  const { aisle } = roomOf(floor, desk);
  const lane = laneOf(desk);
  return [from, { x: from.x, z: lane }, { x: aisle, z: lane }, { x: aisle, z: floor.corridor }];
}

/** The way from one desk to the spot next to another, through the doors and not through walls. */
export function walkBetween(floor: Floor, from: Desk, to: Desk): Point[] {
  const start = chairOf(from);
  const end = visitorOf(to);
  if (from.room === to.room) {
    const { aisle } = roomOf(floor, from);
    const [here, there] = [laneOf(from), laneOf(to)];
    if (here === there) return [start, { x: start.x, z: here }, { x: end.x, z: here }, end];
    return [
      start,
      { x: start.x, z: here },
      { x: aisle, z: here },
      { x: aisle, z: there },
      { x: end.x, z: there },
      end,
    ];
  }
  return [...wayOut(floor, from, start), ...wayOut(floor, to, end).reverse()];
}

/** The way from the front door to a desk, or from an old desk to a new one. */
export function walkHome(floor: Floor, from: Point, to: Desk): Point[] {
  return [from, { x: from.x, z: floor.corridor }, ...wayOut(floor, to, chairOf(to)).reverse()];
}

/** The middle of the table in the mission room. */
export function missionTable(floor: Floor): Point {
  const room = floor.rooms.find((r) => r.id === 'mission')!;
  return { x: (room.left + room.right) / 2, z: room.back + 3.6 };
}
/** Where the person sits who asks for the missions: at the head of the table. */
export function commandSeat(floor: Floor): Point {
  const { x, z } = missionTable(floor);
  return { x: x - 1.95, z };
}
