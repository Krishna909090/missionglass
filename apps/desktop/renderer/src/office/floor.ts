import { ROOMS, type HallId, type RoomId } from './departments';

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
  id: RoomId | HallId;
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

/** Somewhere to be that is no desk. */
export interface Spot extends Point {
  room: HallId;
  /** Where to look from there, as a turn around the upright axis. */
  front: number;
  stands: boolean;
  /** From there to the middle of the corridor. */
  way: Point[];
}

export const MISSION_ROOM = { id: 'mission', name: 'Mission room', color: '#8fd8ff' } as const;
export const CAFE = { id: 'cafe', name: 'Cafeteria', color: '#ffb877' } as const;
export const CINEMA = { id: 'cinema', name: 'Cinema', color: '#ff86b0' } as const;
/** These two are next to the front door, so they stay where they are when the office grows. */
const BREAK_WIDTH = 3.4;
export const isDepartment = (id: Room['id']): id is RoomId =>
  id !== 'mission' && id !== 'cafe' && id !== 'cinema';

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
  const desksIn = (id: Room['id']) => (isDepartment(id) ? (needed[id] ?? 0) : 0);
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
    if (isDepartment(id))
      for (let slot = 0; slot < columns * rowsIn(cell); slot++)
        desks.push({
          room: id,
          slot,
          x: left + SIDE + ((slot % columns) + 0.5) * CELL.x,
          z: area.back + BACK + (Math.floor(slot / columns) + 0.35) * CELL.z,
        });
    return { id, name, color, row, aisle: right - AISLE / 2, ...area };
  });
  const breaks = { left: 0, right: BREAK_WIDTH, aisle: BREAK_WIDTH - AISLE / 2 };
  rooms.push({ ...CAFE, row: 'front', ...breaks, ...front });
  // Without a department there is no back row, and nobody who could watch.
  if (order.length > 0) rooms.push({ ...CINEMA, row: 'back', ...breaks, ...back });
  const last = sides.at(-1)!;
  const isEven = order.length > 0 && order.length % 2 === 0;
  return {
    rooms,
    desks,
    lounge: isEven ? { ...last, ...front } : null,
    left: last.left,
    right: BREAK_WIDTH,
    back: back.back,
    front: front.front,
    corridor: 0,
    entrance: { x: BREAK_WIDTH + 1.2, z: 0 },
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

/** From a desk or another place to the corridor. */
export const wayFrom = (floor: Floor, place: Desk | Spot): Point[] =>
  'way' in place ? place.way : wayOut(floor, place, chairOf(place));
/** The way from anywhere to anywhere else in another room, over the corridor. */
export const walkTo = (floor: Floor, from: readonly Point[], to: Desk | Spot): Point[] => [
  ...from,
  ...wayFrom(floor, to).toReversed(),
];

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

const { PI } = Math;
/**
 * Where agents are when a mission begins: around the table, and behind it when there are many. The
 * first ones get the places that are farthest from the door, so nobody has to pass them.
 */
export function tableSpots(floor: Floor): Spot[] {
  const room = floor.rooms.find((r) => r.id === 'mission')!;
  const { x, z } = missionTable(floor);
  const lane = room.back + 1.7;
  const enter = [
    { x: room.aisle, z: lane },
    { x: room.aisle, z: floor.corridor },
  ];
  const spot = (at: Point, front: number, way: Point[], stands = false): Spot => ({
    ...at,
    room: 'mission',
    front,
    stands,
    way: [at, ...way, ...enter],
  });
  const behind = (dx: number) => spot({ x: x + dx, z: z - 1 }, 0, [{ x: x + dx, z: lane }]);
  /** To the near side of the table, past the end of it. */
  const near = (dx: number, dz: number, stands = false) => {
    const at = { x: x + dx, z: z + dz };
    const [side, row] = [room.right - 0.24, z + 1.42];
    return spot(
      at,
      PI,
      [
        { x: at.x, z: row },
        { x: side, z: row },
        { x: side, z: lane },
      ],
      stands,
    );
  };
  return [
    near(-1.05, 1),
    behind(-1.05),
    near(0, 1),
    behind(0),
    near(1.05, 1),
    behind(1.05),
    spot({ x: x + 1.95, z }, -PI / 2, []),
    ...[-1.6, -0.8, 0, 0.8, 1.6].map((dx) => near(dx, 1.76, true)),
  ];
}

/** The high tables of the cafeteria. */
export function cafeTables(room: Area): Point[] {
  return [2.15, 4.3].map((down) => ({ x: room.left + 1.25, z: room.back + down }));
}
/** The sofas of the cinema, from the front row to the last one. Each has room for three. */
export function cinemaSofas(room: Area): Point[] {
  return [2.55, 1.2].map((up) => ({ x: room.left + 1.4, z: room.front - up }));
}
export const SOFA_SEATS = [-0.7, 0, 0.7];

/** Where agents take a break: places in the cinema and at the coffee tables. */
export function breakSpots(floor: Floor): Spot[] {
  return floor.rooms.flatMap((room): Spot[] => {
    const { id, aisle } = room;
    const leave = (z: number) => [
      { x: aisle, z },
      { x: aisle, z: floor.corridor },
    ];
    if (id === 'cinema')
      return cinemaSofas(room).flatMap((sofa) =>
        SOFA_SEATS.map((dx): Spot => {
          const at = { x: sofa.x + dx, z: sofa.z };
          const lane = sofa.z - 0.55;
          return {
            ...at,
            room: id,
            front: PI,
            stands: false,
            way: [at, { x: at.x, z: lane }, ...leave(lane)],
          };
        }),
      );
    if (id !== 'cafe') return [];
    // At the corners, because from where the camera is nobody hides anybody there.
    return cafeTables(room).flatMap(({ x, z }) =>
      [
        [1, -1],
        [-1, 1],
        [-1, -1],
        [1, 1],
      ].map(([right, down]): Spot => {
        const at = { x: x + right! * 0.5, z: z + down! * 0.5 };
        const lane = z + down! * 1.07;
        const way = right! > 0 ? leave(at.z) : [{ x: at.x, z: lane }, ...leave(lane)];
        const front = Math.atan2(-right!, -down!);
        return { ...at, room: id, front, stands: true, way: [at, ...way] };
      }),
    );
  });
}
