import { RoundedBoxGeometry } from '@react-three/drei';
import { useMemo } from 'react';
import {
  cafeTables,
  cinemaSofas,
  commandSeat,
  isDepartment,
  missionTable,
  SOFA_SEATS,
  type Floor,
  type Room,
} from '../floor';
import { chair, mix } from './Building';
import { Copies, type Copy } from './Copies';
import { Energy, type Lit } from './Energy';
import type { Palette } from './palette';

/** Both are the same in the light and in the dark. */
const CUP = '#eef1f2';
const SCREEN = '#070b0f';
const FLAT: [number, number, number] = [-Math.PI / 2, 0, 0];

/** Where the display of a room hangs, or stands where there is only glass behind it. */
export function displayOf(room: Room): { x: number; y: number; z: number; w: number; h: number } {
  const isWall = room.row === 'back';
  const start = room.left + 0.35;
  const isWide = isWall && room.id !== 'operations';
  return {
    // The servers need the place where the other rooms have their display.
    x: start + (room.id === 'operations' ? 2.95 : 0.95),
    y: isWall ? 1.75 : 1.42,
    z: room.back + (isWall ? 0.08 : 0.35),
    w: isWide ? 1.75 : 1.5,
    h: isWide ? 0.98 : 0.84,
  };
}
export const MISSION_DISPLAY = { w: 3.3, h: 1.6, y: 1.55, z: 0.42 };

/** The equipment of each department. It shines and moves only with the light of its room. */
export function Rooms({ floor, palette }: { floor: Floor; palette: Palette }) {
  const parts = useMemo(() => furnish(floor, palette), [floor, palette]);
  const metal = <meshStandardMaterial roughness={0.35} metalness={palette.dark ? 0.6 : 0.3} />;
  return (
    <group>
      <Copies items={parts.boxes} casts receives>
        <RoundedBoxGeometry args={[1, 1, 1]} radius={0.025} smoothness={2} />
        {metal}
      </Copies>
      <Copies items={parts.plain} casts receives>
        <boxGeometry />
        {metal}
      </Copies>
      <Copies items={parts.rounds} casts receives>
        <cylinderGeometry args={[0.5, 0.5, 1, 40]} />
        {metal}
      </Copies>
      <Copies items={parts.rings} casts>
        <torusGeometry args={[0.5, 0.035, 10, 48]} />
        {metal}
      </Copies>
      <Copies items={parts.leaves} casts>
        <sphereGeometry args={[0.5, 7, 5]} />
        <meshStandardMaterial color={palette.plant} roughness={0.85} flatShading />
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

      <Energy items={parts.planes} order={3}>
        <planeGeometry />
      </Energy>
      <Energy items={parts.cubes} order={3}>
        <boxGeometry />
      </Energy>
      <Energy items={parts.bars} order={3}>
        <boxGeometry />
      </Energy>
      <Energy items={parts.beams} order={2}>
        <cylinderGeometry args={[0.5, 0.3, 1, 40, 1, true]} />
      </Energy>
      <Energy items={parts.tubes} order={3}>
        <cylinderGeometry args={[0.5, 0.5, 1, 40, 1, true]} />
      </Energy>
      <Energy items={parts.domes} order={3}>
        <sphereGeometry args={[0.5, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </Energy>
      <Energy items={parts.lamps} order={3}>
        <sphereGeometry args={[0.5, 18, 12]} />
      </Energy>
    </group>
  );
}

function furnish(floor: Floor, palette: Palette) {
  const list = () => [] as Copy[];
  const lit = () => [] as Lit[];
  const [boxes, plain, rounds, rings, leaves] = [list(), list(), list(), list(), list()];
  const [seats, backs, stems] = [list(), list(), list()];
  const [planes, cubes, bars, beams, tubes, domes, lamps] = [
    lit(),
    lit(),
    lit(),
    lit(),
    lit(),
    lit(),
    lit(),
  ];
  const { furniture, metal, soft } = palette;

  const plant = (x: number, z: number, size = 1) => {
    rounds.push({
      at: [x, 0.17 * size, z],
      size: [0.34 * size, 0.34 * size, 0.34 * size],
      color: soft,
    });
    leaves.push(
      { at: [x, 0.66 * size, z], size: [0.5 * size, 0.72 * size, 0.5 * size], turn: x },
      {
        at: [x + 0.13 * size, 0.5 * size, z + 0.1 * size],
        size: [0.34 * size, 0.42 * size, 0.34 * size],
        turn: z,
      },
    );
  };
  const sofa = (x: number, z: number, cushion: string) =>
    boxes.push(
      { at: [x, 0.24, z], size: [1.7, 0.3, 0.66], color: soft },
      { at: [x, 0.5, z - 0.26], size: [1.7, 0.5, 0.18], color: soft },
      { at: [x - 0.8, 0.38, z], size: [0.16, 0.42, 0.66], color: soft },
      { at: [x + 0.8, 0.38, z], size: [0.16, 0.42, 0.66], color: soft },
      { at: [x, 0.43, z + 0.04], size: [1.4, 0.1, 0.52], color: cushion },
    );
  /** A round table with a light in its middle, for something that floats above it. */
  const projector = (room: Room['id'], x: number, z: number, across: number, high: number) => {
    rounds.push(
      { at: [x, high / 2, z], size: [across * 0.5, high, across * 0.5], color: furniture },
      { at: [x, high, z], size: [across, 0.07, across], color: metal },
    );
    planes.push({
      room,
      kind: 'table',
      at: [x, high + 0.04, z],
      size: [across * 0.94, across * 0.94, 1],
      turn: FLAT,
    });
    beams.push({
      room,
      kind: 'beam',
      at: [x, high + 0.5, z],
      size: [across * 0.95, 0.92, across * 0.95],
    });
  };

  for (const room of floor.rooms) {
    const { id, back } = room;
    const start = room.left + 0.35;
    const accent = (share: number) => mix(furniture, room.color, share);
    if (isDepartment(id)) {
      const { x, y, z, w, h } = displayOf(room);
      boxes.push({ at: [x, y, z - 0.035], size: [w + 0.08, h + 0.08, 0.05], color: furniture });
      if (room.row === 'front')
        for (const side of [-0.35, 0.35])
          plain.push({
            at: [x + side * w, (y - h / 2) / 2, z - 0.04],
            size: [0.05, y - h / 2, 0.05],
            color: metal,
          });
    }
    switch (id) {
      case 'management': {
        // The plan of the work, around a table for those who lead it.
        const [x, z] = [start + 3.3, back + 0.95];
        projector(id, x, z, 1.25, 0.72);
        planes.push(
          { room: id, kind: 'radar', at: [x, 0.98, z], size: [0.98, 0.98, 1], turn: FLAT },
          { room: id, kind: 'notes', at: [x, 1.42, z - 0.12], size: [0.95, 0.56, 1] },
          { room: id, kind: 'notes', at: [x + 1.05, 1.95, back + 0.12], size: [0.9, 0.56, 1] },
        );
        break;
      }
      case 'architecture': {
        // Services and what connects them, as a drawing in the air.
        const [x, z] = [start + 3.35, back + 0.92];
        projector(id, x, z, 1.35, 0.5);
        const services = [
          [0, 1.72, 0, 0.3],
          [-0.42, 1.22, 0.1, 0.24],
          [0.02, 1.1, -0.05, 0.24],
          [0.45, 1.24, 0.06, 0.24],
          [-0.24, 0.78, 0.05, 0.17],
          [0.27, 0.76, 0.02, 0.17],
        ] as const;
        for (const [dx, y, dz, size] of services)
          cubes.push({ room: id, kind: 'cell', at: [x + dx, y, z + dz], size: [size, size, size] });
        for (const [a, b] of [
          [0, 1],
          [0, 2],
          [0, 3],
          [1, 4],
          [2, 4],
          [2, 5],
          [3, 5],
        ] as const) {
          const [from, to] = [services[a]!, services[b]!];
          const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
          const length = Math.hypot(dx, dy);
          bars.push({
            room: id,
            kind: 'strip',
            at: [x + (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, z + (from[2] + to[2]) / 2],
            size: [length - (from[3] + to[3]) / 2, 0.012, 0.012],
            turn: [0, 0, Math.atan2(dy, dx)],
          });
        }
        break;
      }
      case 'development': {
        // Books and parts below, code in the air above.
        const x = start + 2.75;
        for (const shelf of [0, 1, 2]) {
          plain.push({
            at: [x, 0.3 + shelf * 0.44, back + 0.24],
            size: [1.4, 0.035, 0.32],
            color: palette.desk,
          });
          for (let book = 0; book < 10; book++) {
            if ((book + shelf * 3) % 6 === 4) continue;
            const high = 0.22 + (((book * 7 + shelf * 5) % 5) / 5) * 0.12;
            plain.push({
              at: [x - 0.6 + book * 0.13, 0.32 + shelf * 0.44 + high / 2, back + 0.24],
              size: [0.075, high, 0.2],
              color: mix(
                soft,
                book % 3 === 0 ? '#cf3a3c' : room.color,
                (((book * 3 + shelf) % 4) + 1) / 7,
              ),
            });
          }
        }
        for (const side of [-0.72, 0.72])
          plain.push({
            at: [x + side, 0.72, back + 0.24],
            size: [0.045, 1.44, 0.34],
            color: furniture,
          });
        planes.push(
          {
            room: id,
            kind: 'code',
            at: [x - 0.08, 1.98, back + 0.3],
            size: [0.98, 0.72, 1],
            turn: [-0.08, 0.1, 0],
          },
          {
            room: id,
            kind: 'code',
            at: [start + 4.25, 1.5, back + 0.45],
            size: [0.82, 1.1, 1],
            turn: [-0.05, -0.18, 0],
          },
        );
        boxes.push(
          { at: [start + 4.25, 0.36, back + 0.42], size: [0.86, 0.72, 0.5], color: accent(0.12) },
          { at: [start + 4.25, 0.75, back + 0.42], size: [0.94, 0.05, 0.56], color: metal },
        );
        break;
      }
      case 'security': {
        // A door that takes some opening, and a shield.
        const [x, y] = [start + 2.8, 1.12];
        // It needs something to be a door of.
        if (room.row === 'front')
          plain.push({ at: [x, 1.08, back + 0.06], size: [1.95, 2.16, 0.08], color: furniture });
        rounds.push(
          { at: [x, y, back + 0.1], size: [1.75, 0.18, 1.75], tilt: Math.PI / 2, color: metal },
          {
            at: [x, y, back + 0.2],
            size: [1.42, 0.12, 1.42],
            tilt: Math.PI / 2,
            color: accent(0.16),
          },
          { at: [x, y, back + 0.29], size: [0.34, 0.1, 0.34], tilt: Math.PI / 2, color: metal },
        );
        rings.push({ at: [x, y, back + 0.36], size: [0.62, 0.62, 1], color: metal });
        for (let bolt = 0; bolt < 8; bolt++) {
          const angle = (bolt / 8) * Math.PI * 2 + 0.2;
          rounds.push({
            at: [x + Math.cos(angle) * 0.79, y + Math.sin(angle) * 0.79, back + 0.21],
            size: [0.09, 0.07, 0.09],
            tilt: Math.PI / 2,
            color: furniture,
          });
          if (bolt % 2 === 0)
            stems.push({
              at: [x + Math.cos(angle) * 0.14, y + Math.sin(angle) * 0.14, back + 0.36],
              size: [0.04, 0.05, 0.04],
            });
        }
        const at = [start + 4.22, back + 1.05] as const;
        rounds.push(
          { at: [at[0], 0.12, at[1]], size: [1.1, 0.24, 1.1], color: furniture },
          { at: [at[0], 0.52, at[1]], size: [0.3, 0.6, 0.3], color: metal },
        );
        cubes.push({
          room: id,
          kind: 'cell',
          at: [at[0], 1.0, at[1]],
          size: [0.26, 0.26, 0.26],
          turn: [0.6, 0.78, 0],
        });
        planes.push({
          room: id,
          kind: 'table',
          at: [at[0], 0.25, at[1]],
          size: [1.04, 1.04, 1],
          turn: FLAT,
        });
        domes.push({ room: id, kind: 'shield', at: [at[0], 0.25, at[1]], size: [1.02, 2.2, 1.02] });
        break;
      }
      case 'testing': {
        // Whatever is tested stands in the chamber. The lamp shines when an agent here has failed.
        const [x, z] = [start + 2.85, back + 0.85];
        rounds.push(
          { at: [x, 0.13, z], size: [1.15, 0.26, 1.15], color: furniture },
          { at: [x, 1.93, z], size: [1.15, 0.12, 1.15], color: furniture },
        );
        rings.push({ at: [x, 0.27, z], size: [1.1, 1.1, 1], tilt: Math.PI / 2, color: metal });
        tubes.push({ room: id, kind: 'scan', at: [x, 1.07, z], size: [1.02, 1.6, 1.02] });
        cubes.push({
          room: id,
          kind: 'cell',
          at: [x, 0.98, z],
          size: [0.4, 0.4, 0.4],
          turn: [0.62, 0.78, 0],
        });
        stems.push({ at: [x, 2.05, z], size: [0.1, 0.14, 0.1] });
        lamps.push({ room: id, kind: 'lamp', at: [x, 2.17, z], size: [0.2, 0.2, 0.2] });
        boxes.push(
          { at: [start + 1.75, 0.42, back + 1.0], size: [0.5, 0.84, 0.42], color: accent(0.12) },
          {
            at: [start + 1.75, 0.88, back + 1.0],
            size: [0.58, 0.05, 0.5],
            tilt: 0.2,
            color: metal,
          },
        );
        planes.push({
          room: id,
          kind: 'code',
          at: [start + 1.75, 0.915, back + 1.005],
          size: [0.46, 0.36, 1],
          turn: [-1.37, 0, 0],
        });
        break;
      }
      case 'operations': {
        for (let rack = 0; rack < 3; rack++) {
          const x = start + 0.36 + rack * 0.74;
          boxes.push({ at: [x, 1.0, back + 0.45], size: [0.66, 2.0, 0.72], color: furniture });
          planes.push({
            room: id,
            kind: 'leds',
            at: [x, 1.0, back + 0.817],
            size: [0.52, 1.76, 1],
          });
          bars.push({
            room: id,
            kind: 'strip',
            at: [x, 2.01, back + 0.8],
            size: [0.6, 0.014, 0.014],
          });
        }
        boxes.push(
          { at: [start + 2.95, 0.4, back + 0.95], size: [1.4, 0.8, 0.42], color: accent(0.1) },
          {
            at: [start + 2.95, 0.83, back + 0.95],
            size: [1.48, 0.05, 0.5],
            tilt: 0.2,
            color: metal,
          },
        );
        planes.push(
          {
            room: id,
            kind: 'leds',
            at: [start + 2.6, 0.866, back + 0.955],
            size: [0.56, 0.34, 1],
            turn: [-1.37, 0, 0],
          },
          {
            room: id,
            kind: 'radar',
            at: [start + 3.32, 0.866, back + 0.955],
            size: [0.36, 0.36, 1],
            turn: [-1.37, 0, 0],
          },
        );
        break;
      }
      case 'open':
        sofa(start + 2.9, back + 0.55, mix(soft, room.color, 0.3));
        break;
      case 'mission': {
        const table = missionTable(floor);
        const seat = commandSeat(floor);
        const { w, h, y, z } = MISSION_DISPLAY;
        // On the side of the person, because the others come in on the right.
        const desk = { x: table.x - 2.1, z: table.z - 1.6 };
        boxes.push(
          { at: [table.x, y, back + z - 0.04], size: [w + 0.12, h + 0.12, 0.07], color: furniture },
          { at: [table.x, 0.71, table.z], size: [3.1, 0.09, 1.3], color: palette.desk },
          { at: [table.x, 0.34, table.z], size: [1.7, 0.66, 0.5], color: furniture },
          // The high chair of the commander.
          { at: [seat.x - 0.33, 0.95, seat.z], size: [0.09, 1.05, 0.62], color: furniture },
          { at: [seat.x - 0.02, 0.6, seat.z - 0.33], size: [0.42, 0.06, 0.07], color: furniture },
          { at: [seat.x - 0.02, 0.6, seat.z + 0.33], size: [0.42, 0.06, 0.07], color: furniture },
          // Here a lamp says that an agent waits for the person.
          { at: [desk.x, 0.45, desk.z], size: [0.5, 0.9, 0.42], color: accent(0.1) },
          {
            at: [desk.x, 0.93, desk.z],
            size: [0.58, 0.05, 0.5],
            tilt: 0.2,
            color: metal,
          },
        );
        for (const side of [-1.2, 1.2])
          plain.push({
            at: [table.x + side, 0.38, back + z - 0.05],
            size: [0.07, 0.76, 0.07],
            color: metal,
          });
        chair({ seats, backs, stems }, seat.x, seat.z, Math.PI / 2);
        chair({ seats, backs, stems }, table.x + 1.95, table.z, -Math.PI / 2);
        for (const x of [-1.05, 0, 1.05])
          chair({ seats, backs, stems }, table.x + x, table.z - 1.0, 0);
        for (const x of [-1.05, 0, 1.05])
          chair({ seats, backs, stems }, table.x + x, table.z + 1.0, Math.PI);
        planes.push(
          {
            room: id,
            kind: 'table',
            at: [table.x, 0.762, table.z],
            size: [2.7, 1.12, 1],
            turn: FLAT,
          },
          {
            room: id,
            kind: 'code',
            at: [desk.x, 0.966, desk.z + 0.005],
            size: [0.44, 0.34, 1],
            turn: [-1.37, 0, 0],
          },
        );
        beams.push({
          room: id,
          kind: 'beam',
          at: [table.x, 1.16, table.z],
          size: [2.5, 0.78, 1.05],
        });
        lamps.push({
          room: id,
          kind: 'lamp',
          at: [desk.x + 0.2, 1.06, desk.z - 0.15],
          size: [0.15, 0.15, 0.15],
        });
        plant(room.left + 0.5, room.back + 0.5, 1.1);
        break;
      }
      case 'cafe': {
        // A counter with a coffee machine, and high tables to stand at.
        const [x, z] = [room.left + 1.25, back + 0.5];
        boxes.push(
          { at: [x, 0.5, z], size: [2.05, 1.0, 0.5], color: accent(0.16) },
          { at: [x, 1.03, z], size: [2.17, 0.06, 0.62], color: palette.desk },
          { at: [x - 0.62, 1.29, z - 0.04], size: [0.62, 0.46, 0.38], color: metal },
          { at: [x - 0.62, 1.24, z + 0.14], size: [0.5, 0.2, 0.08], color: furniture },
          { at: [x + 0.42, 1.72, z - 0.24], size: [0.92, 0.92, 0.05], color: furniture },
        );
        plain.push({ at: [x + 0.42, 1.16, z - 0.24], size: [0.05, 0.3, 0.05], color: metal });
        planes.push({
          room: id,
          kind: 'cup',
          at: [x + 0.42, 1.72, z - 0.2],
          size: [0.84, 0.84, 1],
        });
        bars.push(
          { room: id, kind: 'strip', at: [x, 0.96, z + 0.256], size: [1.9, 0.018, 0.012] },
          { room: id, kind: 'strip', at: [x - 0.62, 1.42, z + 0.156], size: [0.46, 0.02, 0.012] },
        );
        const cup = (at: Copy['at']) => rounds.push({ at, size: [0.08, 0.09, 0.08], color: CUP });
        for (const dx of [-0.82, -0.68, -0.54, -0.4]) cup([x + dx, 1.565, z - 0.04]);
        for (const dx of [0.3, 0.42, 0.54]) cup([x + dx, 1.105, z + 0.12]);
        cup([x - 0.62, 1.105, z + 0.2]);
        for (const table of cafeTables(room)) {
          rounds.push(
            { at: [table.x, 1.0, table.z], size: [0.78, 0.05, 0.78], color: palette.desk },
            { at: [table.x, 0.5, table.z], size: [0.08, 0.98, 0.08], color: metal },
            { at: [table.x, 0.03, table.z], size: [0.46, 0.04, 0.46], color: metal },
          );
          rings.push({
            at: [table.x, 0.98, table.z],
            size: [0.78, 0.78, 0.4],
            tilt: Math.PI / 2,
            color: accent(0.5),
          });
        }
        plant(room.left + 0.34, back + 3.22, 0.95);
        break;
      }
      case 'cinema': {
        const [x, y, z] = [room.left + 1.55, 1.68, room.front - 4.38];
        boxes.push({ at: [x, y, z], size: [2.86, 1.64, 0.06], color: SCREEN });
        for (const side of [-1.15, 1.15])
          plain.push({ at: [x + side, 0.44, z], size: [0.07, 0.88, 0.07], color: metal });
        planes.push({ room: id, kind: 'film', at: [x, y, z + 0.04], size: [2.72, 1.5, 1] });
        // They stand with their backs to the corridor, so the film is seen from there as well.
        const cushion = mix(soft, room.color, 0.42);
        for (const sofa of cinemaSofas(room)) {
          boxes.push(
            { at: [sofa.x, 0.23, sofa.z], size: [2.3, 0.3, 0.68], color: soft },
            { at: [sofa.x, 0.5, sofa.z + 0.3], size: [2.3, 0.62, 0.18], color: soft },
            { at: [sofa.x - 1.12, 0.36, sofa.z], size: [0.15, 0.44, 0.7], color: soft },
            { at: [sofa.x + 1.12, 0.36, sofa.z], size: [0.15, 0.44, 0.7], color: soft },
          );
          for (const dx of SOFA_SEATS)
            boxes.push({
              at: [sofa.x + dx, 0.41, sofa.z - 0.05],
              size: [0.66, 0.1, 0.54],
              color: cushion,
            });
        }
      }
    }
  }
  if (floor.lounge) {
    const { left, right, back, front } = floor.lounge;
    const [x, z] = [(left + right) / 2, (back + front) / 2];
    sofa(x, z - 0.9, mix(soft, palette.desk, 0.4));
    rounds.push(
      { at: [x, 0.17, z + 0.3], size: [0.3, 0.34, 0.3], color: metal },
      { at: [x, 0.36, z + 0.3], size: [0.95, 0.05, 0.95], color: palette.desk },
    );
    plant(left + 0.6, front - 0.6, 1.3);
    plant(right - 0.6, front - 0.6, 1.1);
    plant(x - 1.5, z - 1, 1);
  }
  plant(floor.left + 0.5, floor.corridor, 1.15);
  return {
    boxes,
    plain,
    rounds,
    rings,
    leaves,
    seats,
    backs,
    stems,
    planes,
    cubes,
    bars,
    beams,
    tubes,
    domes,
    lamps,
  };
}
