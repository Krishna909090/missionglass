import { RoundedBoxGeometry } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { CanvasTexture, Color, SRGBColorSpace, type Group } from 'three';
import { CORRIDOR, type Floor, type Room } from '../floor';
import { Copies, type Copy } from './Copies';
import { Energy, type Lit } from './Energy';
import type { Palette } from './palette';

export const mix = (from: string, to: string, share: number) =>
  `#${new Color(from).lerp(new Color(to), share).getHexString()}`;

const WALL = 2.9;
const GLASS = 1.15;
const DOOR = 0.52;
/** The table of a desk, seen from the chair. */
export const TABLE = { y: 0.74, z: 0.62 };

/** Walls, floors, glass and desks. Built again only when rooms or desks come or go. */
export function Building({
  floor,
  palette,
  onEnter,
}: {
  floor: Floor;
  palette: Palette;
  /** Someone wants to look at one room. */
  onEnter: (room: Room) => void;
}) {
  const parts = useMemo(() => build(floor, palette), [floor, palette]);
  const { left, right, back, front } = floor;
  const [width, depth] = [right - left, front - back];
  const [x, z] = [(left + right) / 2, (back + front) / 2];
  const backWall = useRef<Group>(null);
  const leftWall = useRef<Group>(null);
  // From behind, a wall would hide the office. So it is only there for whoever is in front of it.
  useFrame(({ camera }) => {
    const eye = camera.matrixWorld.elements;
    if (backWall.current) backWall.current.visible = eye[10]! > 0.02;
    if (leftWall.current) leftWall.current.visible = eye[8]! > 0.02;
  });
  const enter = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    const { point } = event;
    const room = floor.rooms.find(
      (r) => point.x > r.left && point.x < r.right && point.z > r.back && point.z < r.front,
    );
    if (room) onEnter(room);
  };
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.4} receiveShadow raycast={() => null}>
        <planeGeometry args={[220, 220]} />
        <shadowMaterial opacity={palette.dark ? 0.4 : 0.14} />
      </mesh>
      <mesh position={[x, -0.2, z]} receiveShadow castShadow raycast={() => null}>
        <boxGeometry args={[width + 0.7, 0.38, depth + 0.7]} />
        <meshStandardMaterial color={palette.base} roughness={0.45} metalness={0.5} />
      </mesh>
      <mesh position={[x, -0.005, z]} raycast={() => null}>
        <boxGeometry args={[width + 0.5, 0.02, depth + 0.5]} />
        <meshStandardMaterial color={palette.metal} roughness={0.35} metalness={0.7} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[x, 0.008, z]} receiveShadow onDoubleClick={enter}>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial color={palette.corridor} {...palette.gloss} />
      </mesh>
      <Copies items={parts.plates} receives>
        <boxGeometry />
        <meshStandardMaterial {...palette.gloss} />
      </Copies>
      <Copies items={parts.seams}>
        <boxGeometry />
        <meshStandardMaterial color={palette.seam} roughness={0.9} />
      </Copies>
      <Copies items={parts.guides}>
        <boxGeometry />
        <meshBasicMaterial color={palette.guide} toneMapped={false} />
      </Copies>

      <group ref={backWall}>
        <Copies items={parts.backWall} casts receives>
          <boxGeometry />
          <meshStandardMaterial roughness={0.7} metalness={0.15} />
        </Copies>
      </group>
      <group ref={leftWall}>
        <Copies items={parts.leftWall} casts receives>
          <boxGeometry />
          <meshStandardMaterial roughness={0.7} metalness={0.15} />
        </Copies>
        <Lettering floor={floor} palette={palette} />
      </group>
      <Copies items={parts.glass}>
        <boxGeometry />
        <meshStandardMaterial
          color={palette.glass}
          transparent
          opacity={palette.glassOpacity}
          roughness={0.05}
          metalness={0.2}
          depthWrite={false}
        />
      </Copies>
      <Copies items={parts.rails} casts>
        <boxGeometry />
        <meshStandardMaterial color={palette.metal} roughness={0.3} metalness={0.75} />
      </Copies>
      <Energy items={parts.strips}>
        <boxGeometry />
      </Energy>
      <Energy items={parts.pools}>
        <planeGeometry />
      </Energy>

      <Copies items={parts.tables} casts receives>
        <RoundedBoxGeometry args={[1.42, 0.05, 0.68]} radius={0.02} smoothness={3} />
        <meshStandardMaterial
          color={palette.desk}
          roughness={palette.dark ? 0.35 : 0.5}
          metalness={palette.dark ? 0.4 : 0}
        />
      </Copies>
      <Copies items={parts.sides} casts>
        <RoundedBoxGeometry args={[1, 1, 1]} radius={0.04} smoothness={2} />
        <meshStandardMaterial color={palette.deskSide} roughness={0.45} metalness={0.3} />
      </Copies>
      <Copies items={parts.seats} casts receives>
        <RoundedBoxGeometry args={[0.5, 0.08, 0.48]} radius={0.035} smoothness={3} />
        <meshStandardMaterial color={palette.soft} roughness={0.7} />
      </Copies>
      <Copies items={parts.backs} casts>
        <RoundedBoxGeometry args={[0.44, 0.58, 0.06]} radius={0.028} smoothness={3} />
        <meshStandardMaterial color={palette.soft} roughness={0.7} />
      </Copies>
      <Copies items={parts.stems} casts>
        <cylinderGeometry args={[0.5, 0.5, 1, 14]} />
        <meshStandardMaterial color={palette.metal} roughness={0.3} metalness={0.75} />
      </Copies>
      <Copies items={parts.small}>
        <boxGeometry />
        <meshStandardMaterial color={palette.furniture} roughness={0.5} metalness={0.3} />
      </Copies>
      {floor.rooms.map((room) => (
        <Sign key={room.id} room={room} palette={palette} />
      ))}
    </group>
  );
}

function build(floor: Floor, palette: Palette) {
  const { left, right, back, front, rooms, desks, corridor } = floor;
  const list = () => [] as Copy[];
  const [plates, seams, guides, backWall, leftWall] = [list(), list(), list(), list(), list()];
  const [glass, rails, tables, sides, small] = [list(), list(), list(), list(), list()];
  const [seats, backs, stems] = [list(), list(), list()];
  const strips: Lit[] = [];
  const pools: Lit[] = [];

  // The two far sides are walls with ribs. The near ones are open, so that the view is free.
  const side = mix(palette.wall, '#000000', palette.dark ? 0.15 : 0.05);
  const [middle, halfway] = [(left + right) / 2, (back + front) / 2];
  backWall.push(
    {
      at: [middle, WALL / 2, back - 0.08],
      size: [right - left + 0.3, WALL, 0.12],
      color: palette.wall,
    },
    {
      at: [middle, WALL + 0.03, back - 0.06],
      size: [right - left + 0.34, 0.07, 0.24],
      color: palette.wallTop,
    },
    { at: [middle, 0.09, back + 0.0], size: [right - left, 0.18, 0.06], color: palette.rib },
  );
  leftWall.push(
    { at: [left - 0.08, WALL / 2, halfway], size: [0.12, WALL, front - back], color: side },
    {
      at: [left - 0.06, WALL + 0.03, halfway],
      size: [0.24, 0.07, front - back + 0.1],
      color: palette.wallTop,
    },
    { at: [left, 0.09, halfway], size: [0.06, 0.18, front - back], color: palette.rib },
  );
  for (const { right: x } of rooms.filter((room) => room.row === 'back'))
    backWall.push({ at: [x, WALL / 2, back], size: [0.16, WALL, 0.14], color: palette.rib });
  for (const z of new Set([back, corridor - CORRIDOR / 2, corridor + CORRIDOR / 2, front - 0.1]))
    leftWall.push({ at: [left, WALL / 2, z], size: [0.14, WALL, 0.16], color: palette.rib });

  for (const z of [corridor - 0.92, corridor + 0.92])
    guides.push({ at: [middle, 0.014, z], size: [right - left - 0.6, 0.004, 0.022] });
  for (let x = left + 1; x < right - 0.6; x += 1.6)
    guides.push({ at: [x, 0.014, corridor], size: [0.5, 0.004, 0.03] });

  const pane = (x: number, z: number, length: number, along: 'x' | 'z') => {
    const size = (thick: number, high: number): [number, number, number] =>
      along === 'x' ? [length, high, thick] : [thick, high, length];
    glass.push({ at: [x, GLASS / 2, z], size: size(0.03, GLASS) });
    rails.push(
      { at: [x, GLASS, z], size: size(0.045, 0.035) },
      { at: [x, 0.03, z], size: size(0.06, 0.05) },
    );
  };

  if (floor.lounge) {
    const { lounge } = floor;
    pane(lounge.right, (lounge.back + lounge.front) / 2, lounge.front - lounge.back, 'z');
  }
  for (const room of rooms) {
    const [width, depth] = [room.right - room.left, room.front - room.back];
    const [x, z] = [(room.left + room.right) / 2, (room.back + room.front) / 2];
    plates.push({
      at: [x, 0.01, z],
      size: [width - 0.12, 0.016, depth - 0.12],
      color: mix(palette.floor, room.color, palette.tint * (room.id === 'open' ? 0.4 : 1)),
    });
    for (let at = room.left + 1.3; at < room.right - 0.5; at += 1.3)
      seams.push({ at: [at, 0.0185, z], size: [0.012, 0.002, depth - 0.12] });
    for (let at = room.back + 1.3; at < room.front - 0.5; at += 1.3)
      seams.push({ at: [x, 0.0185, at], size: [width - 0.12, 0.002, 0.012] });
    if (room.right < right - 0.01) pane(room.right, z, depth, 'z');

    // A gap in the glass is the door.
    const from = room.aisle - DOOR;
    const isBack = room.row === 'back';
    const edge = isBack ? room.front : room.back;
    pane((room.left + from) / 2, edge, from - room.left, 'x');
    rails.push({ at: [from, GLASS / 2 + 0.05, edge], size: [0.07, GLASS + 0.1, 0.09] });

    // The border of the room shines as brightly as the room is busy.
    const inner = { left: room.left + 0.09, right: room.right - 0.09 };
    const lamp = (at: Lit['at'], size: Lit['size'] & object) =>
      strips.push({ room: room.id, kind: 'strip', at, size });
    lamp([x, 0.022, room.back + 0.09], [width - 0.2, 0.012, 0.03]);
    lamp([x, 0.022, room.front - 0.09], [width - 0.2, 0.012, 0.03]);
    lamp([inner.left, 0.022, z], [0.03, 0.012, depth - 0.2]);
    lamp([inner.right, 0.022, z], [0.03, 0.012, depth - 0.2]);
    lamp([(room.left + from) / 2, GLASS + 0.022, edge], [from - room.left, 0.012, 0.03]);
    lamp([from, GLASS + 0.112, edge], [0.075, 0.02, 0.095]);
    if (isBack) lamp([x, WALL - 0.12, room.back + 0.0], [width - 0.5, 0.03, 0.02]);
    pools.push({
      room: room.id,
      kind: 'pool',
      at: [x, 0.021, z],
      size: [width * 1.15, depth * 1.1, 1],
      turn: [-Math.PI / 2, 0, 0],
    });
  }

  for (const { x, z, room } of desks) {
    tables.push({ at: [x, TABLE.y, z + TABLE.z] });
    for (const at of [-0.6, 0.6])
      sides.push({
        at: [x + at, TABLE.y / 2 - 0.02, z + TABLE.z],
        size: [0.09, TABLE.y - 0.04, 0.56],
      });
    strips.push({
      room,
      kind: 'strip',
      at: [x, TABLE.y - 0.012, z + TABLE.z + 0.342],
      size: [1.3, 0.016, 0.008],
    });
    small.push(
      { at: [x, TABLE.y + 0.035, z + TABLE.z - 0.16], size: [0.42, 0.018, 0.14] },
      { at: [x + 0.32, TABLE.y + 0.035, z + TABLE.z - 0.14], size: [0.07, 0.022, 0.1] },
      { at: [x - 0.5, TABLE.y + 0.032, z + TABLE.z - 0.02], size: [0.17, 0.014, 0.24] },
    );
    stems.push(
      { at: [x, TABLE.y + 0.08, z + TABLE.z + 0.14], size: [0.035, 0.12, 0.035] },
      { at: [x, TABLE.y + 0.03, z + TABLE.z + 0.14], size: [0.24, 0.012, 0.16] },
    );
    chair({ seats, backs, stems }, x, z - 0.02, 0);
  }
  return {
    plates,
    seams,
    guides,
    backWall,
    leftWall,
    glass,
    rails,
    strips,
    pools,
    tables,
    sides,
    small,
    seats,
    backs,
    stems,
  };
}

export function chair(
  { seats, backs, stems }: Record<'seats' | 'backs' | 'stems', Copy[]>,
  x: number,
  z: number,
  turn: number,
) {
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  seats.push({ at: [x, 0.42, z], turn });
  backs.push({ at: [x - sin * 0.29, 0.8, z - cos * 0.29], turn, tilt: -0.1 });
  stems.push(
    { at: [x, 0.23, z], size: [0.06, 0.34, 0.06] },
    { at: [x, 0.04, z], size: [0.44, 0.035, 0.44] },
  );
}

/** The name of a room, painted on its floor. */
function Sign({ room, palette }: { room: Room; palette: Palette }) {
  // On a light floor the colours of the rooms are too pale to read.
  const color = palette.dark ? room.color : mix(room.color, '#0c161c', 0.62);
  const { texture, ratio } = useMemo(
    () => paint(room.name.toUpperCase(), color, 0.1),
    [room.name, color],
  );
  useEffect(() => () => texture.dispose(), [texture]);
  const height = 0.36;
  return (
    <mesh
      rotation-x={-Math.PI / 2}
      position={[room.left + 0.35 + (height * ratio) / 2, 0.024, room.front - 0.4]}
      raycast={() => null}
    >
      <planeGeometry args={[height * ratio, height]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** Whose house this is. */
function Lettering({ floor, palette }: { floor: Floor; palette: Palette }) {
  const { texture, ratio } = useMemo(() => paint('MISSIONGLASS', palette.letters, 0.22), [palette]);
  useEffect(() => () => texture.dispose(), [texture]);
  // On the wall of the back row, or of the front row while there is no other.
  const edge = floor.corridor - CORRIDOR / 2;
  const [from, to] = floor.back < edge ? [floor.back, edge] : [edge + CORRIDOR, floor.front];
  const height = Math.min(0.72, (to - from - 0.6) / ratio);
  return (
    <mesh
      rotation-y={Math.PI / 2}
      position={[floor.left, 1.95, (from + to) / 2]}
      raycast={() => null}
    >
      <planeGeometry args={[height * ratio, height]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
function paint(text: string, color: string, spacing: number) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  const prepare = () => {
    context.font = `650 60px ${FONT}`;
    context.letterSpacing = `${spacing * 60}px`;
    context.fillStyle = color;
    context.textBaseline = 'middle';
  };
  prepare();
  canvas.width = Math.ceil(context.measureText(text).width) + 8;
  canvas.height = 88;
  // A canvas forgets everything when its size changes.
  prepare();
  context.fillText(text, 4, 46);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return { texture, ratio: canvas.width / canvas.height };
}
