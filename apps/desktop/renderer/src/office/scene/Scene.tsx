import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { PCFShadowMap, PMREMGenerator, Vector3, type DirectionalLight } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MissionStatus, MissionView } from '@missionglass/mission-model';
import type { CrewMember, MissionReport, RoomReport } from '../crew';
import type { HallId, RoomId } from '../departments';
import {
  chooseRooms,
  desksNeeded,
  planFloor,
  seat,
  type DesksNeeded,
  type Floor,
  type Room,
  type Seating,
} from '../floor';
import { spreadOn, type Shift } from '../spread';
import { useOffice } from '../store';
import { Building } from './Building';
import { Camera, type CameraOrder, type Inset } from './Camera';
import { Crew } from './Crew';
import { Displays } from './Displays';
import { EnergyField } from './Energy';
import { Connections, Couriers, MissionMap } from './Links';
import { usePalette, type Palette } from './palette';
import { Rooms } from './Rooms';
import { Stage } from './stage';

export interface SceneProps {
  members: readonly CrewMember[];
  /** The agents that the filters leave. */
  shown: ReadonlySet<string>;
  selected: string | null;
  /** Whom the selected agent has exchanged messages with. */
  partners: readonly string[];
  reports: readonly RoomReport[];
  mission: MissionReport;
  missionStatus: MissionStatus | null;
  missionView: MissionView | null;
  above: boolean;
  /** The room that fills the picture. */
  room: RoomId | HallId | null;
  order: CameraOrder | null;
  tour: boolean;
  inset: Inset;
  still: boolean;
  offline: boolean;
  /** The name tags, which lie over the picture and are moved with it. */
  tags: RefObject<Map<string, HTMLElement>>;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onRoom: (id: Room['id']) => void;
  onDrag: () => void;
  /** Drawing takes too long on this computer, or does not work at all. */
  onTrouble: (kind: 'slow' | 'lost') => void;
}

const seatsOf = (before: Seating, members: readonly CrewMember[]) =>
  seat(
    before,
    members.map((m) => ({ id: m.id, room: m.assignment.room })),
  );

interface Seated {
  members: readonly CrewMember[];
  seating: Seating;
  rooms: RoomId[];
  /** What the building is made from, as text: it is built again only when this is another one. */
  plan: string;
}
function settle(members: readonly CrewMember[], before?: Seated): Seated {
  const seating = seatsOf(before?.seating ?? new Map(), members);
  const needed = desksNeeded(seating);
  const rooms = chooseRooms(before?.rooms ?? [], needed);
  return { members, seating, rooms, plan: JSON.stringify([needed, rooms]) };
}

export default function Scene(props: SceneProps) {
  const { members, missionStatus, selected, room, still, offline, onSelect } = props;
  const palette = usePalette();
  const [stage] = useState(() => new Stage());
  // Who sits where follows from who sat where before, and so does which room is where.
  const [seated, setSeated] = useState(() => settle(members));
  if (seated.members !== members) setSeated(settle(members, seated));
  const { seating, plan } = seated;
  const floor = useMemo(() => {
    const [needed, rooms] = JSON.parse(plan) as [DesksNeeded, RoomId[]];
    return planFloor(needed, rooms);
  }, [plan]);

  useEffect(() => stage.limit({ still, offline }), [stage, still, offline]);
  useEffect(
    () => stage.arrange(members, floor, seating, missionStatus),
    [stage, members, floor, seating, missionStatus],
  );
  const cues = useOffice((office) => office.cues);
  const played = useRef(cues.at(-1));
  useEffect(() => {
    const next = played.current ? cues.lastIndexOf(played.current) + 1 : 0;
    for (const cue of cues.slice(next)) stage.play(cue);
    played.current = cues.at(-1);
  }, [stage, cues]);

  // One more than there are agents, for the person.
  const size = Math.ceil((members.length + 1) / 16) * 16;
  return (
    <Canvas
      orthographic
      // Nothing is drawn while nothing changes.
      frameloop="demand"
      dpr={[1, 2]}
      shadows={{ type: PCFShadowMap }}
      camera={{ near: 0.1, far: 200, position: [40, 34, 40], zoom: 30 }}
      onPointerMissed={(event) => event.type === 'click' && onSelect(null)}
      aria-hidden
    >
      <Watch stage={stage} onTrouble={props.onTrouble} />
      <Light palette={palette} floor={floor} />
      <EnergyField stage={stage} palette={palette}>
        <Building floor={floor} palette={palette} onEnter={({ id }) => props.onRoom(id)} />
        <Rooms floor={floor} palette={palette} />
      </EnergyField>
      <Displays floor={floor} reports={props.reports} mission={props.mission} />
      <MissionMap stage={stage} floor={floor} palette={palette} view={props.missionView} />
      <Crew
        stage={stage}
        palette={palette}
        shown={props.shown}
        selected={selected}
        size={size}
        onSelect={onSelect}
        onHover={props.onHover}
      />
      <Connections stage={stage} palette={palette} selected={selected} partners={props.partners} />
      <Couriers stage={stage} palette={palette} />
      <Camera
        floor={floor}
        above={props.above}
        room={floor.rooms.find((r) => r.id === room) ?? null}
        order={props.order}
        selected={selected}
        stage={stage}
        still={still}
        tour={props.tour}
        inset={props.inset}
        onDrag={props.onDrag}
      />
      <Tags stage={stage} tags={props.tags} still={still} />
    </Canvas>
  );
}

/** A window that needs this many slow pictures in a row is too slow for this. */
const SAMPLE = 90;
const MOST_LATE = 60;
const FIDGET_EVERY = 9000;

/** Asks for as many pictures as the movement needs: none, 30 or 60 in a second. */
function Watch({ stage, onTrouble }: { stage: Stage; onTrouble: SceneProps['onTrouble'] }) {
  const invalidate = useThree((state) => state.invalidate);
  const canvas = useThree((state) => state.gl.domElement);
  const setDpr = useThree((state) => state.setDpr);
  const slow = useRef({ frames: 0, late: 0, tries: 0 });
  useEffect(() => {
    let request = 0;
    let last = 0;
    const tick = (now: number) => {
      if (stage.pace === 'still') return void (request = 0);
      if (now - last >= (stage.pace === 'calm' ? 32 : 0)) {
        last = now;
        invalidate();
      }
      request = requestAnimationFrame(tick);
    };
    const start = () => void (request ||= requestAnimationFrame(tick));
    const stop = stage.onWake(start);
    start();
    const timer = setInterval(() => document.hidden || stage.fidget(), FIDGET_EVERY);
    return () => {
      stop();
      clearInterval(timer);
      cancelAnimationFrame(request);
    };
  }, [stage, invalidate]);
  useEffect(() => {
    const lost = () => onTrouble('lost');
    canvas.addEventListener('webglcontextlost', lost);
    return () => canvas.removeEventListener('webglcontextlost', lost);
  }, [canvas, onTrouble]);

  useFrame((_, delta) => {
    const count = slow.current;
    if (stage.pace === 'lively') {
      count.frames++;
      if (delta > 0.045 && delta < 0.5) count.late++;
      if (count.frames >= SAMPLE) {
        if (count.late > MOST_LATE) {
          count.tries++;
          if (count.tries === 1) setDpr(1);
          else if (count.tries === 3) onTrouble('slow');
        }
        count.frames = count.late = 0;
      }
    }
    // After a pause the first step would be as long as the pause.
    stage.step(Math.min(delta, 0.05));
    // Before everything that draws what the stage says. Above zero, nothing would be drawn at all.
  }, -2);
  return null;
}

function Light({ palette, floor }: { palette: Palette; floor: Floor }) {
  const get = useThree((state) => state.get);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const { gl, scene } = get();
    const generator = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = generator.fromScene(room, 0.04);
    scene.environment = target.texture;
    invalidate();
    return () => {
      scene.environment = null;
      target.dispose();
      room.dispose();
      generator.dispose();
    };
  }, [get, invalidate]);
  useEffect(() => {
    const { gl, scene } = get();
    scene.environmentIntensity = palette.reflections;
    gl.toneMappingExposure = palette.exposure;
    invalidate();
  }, [get, palette, invalidate]);
  const { left, right, back, front } = floor;
  const [x, z] = [(left + right) / 2, (back + front) / 2];
  const reach = Math.max(right - left, front - back) / 2 + 3;
  return (
    <>
      <hemisphereLight args={[palette.sky, palette.ground, palette.ambient]} />
      <directionalLight color={palette.guide} intensity={palette.rim} position={[16, 9, -14]} />
      <directionalLight
        key={[x, z, reach].join()}
        color={palette.sunlight}
        intensity={palette.sun}
        position={[x - 9, 22, z + 13]}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-radius={4}
        ref={(light: DirectionalLight | null) => {
          if (!light) return;
          light.target.position.set(x, 0, z);
          light.target.updateMatrixWorld();
          const { camera } = light.shadow;
          Object.assign(camera, {
            left: -reach,
            right: reach,
            top: reach,
            bottom: -reach,
            far: 60,
          });
          camera.updateProjectionMatrix();
        }}
      />
    </>
  );
}

const spot = new Vector3();
/** From here on, a name also says in words what its agent does. */
const CLOSE = 60;
/** Below this, as in a narrow window, a name would be larger than its agent. */
const FAR = 22;
/** Keeps each name tag above the head it belongs to, and next to the others instead of over them. */
function Tags({ stage, tags, still }: Pick<SceneProps, 'tags' | 'still'> & { stage: Stage }) {
  const shifts = useRef(new Map<string, Shift>());
  const sizes = useRef(new Map<string, { width: number; height: number }>());
  useFrame(({ camera, size, invalidate }, delta) => {
    camera.updateMatrixWorld();
    const placed = [...tags.current].flatMap(([id, tag]) => {
      const body = stage.find(id);
      if (!body) return [];
      // A tag that says more under the pointer covers its neighbours, instead of pushing them away.
      if (!sizes.current.has(id) || !tag.querySelector('[data-hovered]'))
        sizes.current.set(id, { width: tag.offsetWidth, height: tag.offsetHeight });
      const isUp = body.walk !== null || body.spot?.stands === true;
      const height = body.look === 'absent' ? 1.1 : isUp ? 2.14 : 1.8;
      spot.set(body.x, height, body.z).project(camera);
      const x = ((spot.x + 1) / 2) * size.width;
      const y = ((1 - spot.y) / 2) * size.height;
      const isWalking = body.walk !== null;
      return { id, tag, x, y, depth: spot.z, isWalking, ...sizes.current.get(id)! };
    });
    const known = shifts.current;
    const last = placed.map(({ id }) => known.get(id));
    const stays = still ? 0 : Math.exp(-Math.min(delta, 0.05) * 6);
    const someoneWalks = placed.some((tag) => tag.isWalking);
    let moved = 0;
    spreadOn(placed, last, stays, someoneWalks).forEach((next, i) => {
      const { id, tag, x, y, width, depth, isWalking } = placed[i]!;
      const before = last[i] ?? next;
      moved = Math.max(moved, Math.abs(next.x - before.x), Math.abs(next.y - before.y));
      known.set(id, next);
      Object.assign(tag.style, {
        transform: `translate(${(x + next.x).toFixed(1)}px, ${(y + next.y).toFixed(1)}px) translate(-50%, -100%)`,
        zIndex: String(Math.round((1 - depth) * 5000)),
      });
      // Where it stood without the others, for the small arrow that points to the agent.
      const most = Math.max(0, width / 2 - 10);
      const arrow = Math.max(-most, Math.min(most, -next.x));
      tag.style.setProperty('--arrow', `${arrow.toFixed(1)}px`);
      const isAside = String(Math.hypot(next.x, next.y) > 6);
      if (tag.dataset.aside !== isAside) tag.setAttribute('data-aside', isAside);
      // Around the table everyone is close together, and their names would hide them.
      const meets = String(stage.find(id)?.spot?.room === 'mission' && !isWalking);
      if (tag.dataset.meets !== meets) tag.setAttribute('data-meets', meets);
      const close = String(camera.zoom >= CLOSE);
      if (tag.dataset.close !== close) tag.setAttribute('data-close', close);
      const far = String(camera.zoom < FAR);
      if (tag.dataset.far !== far) tag.setAttribute('data-far', far);
    });
    for (const id of known.keys())
      if (!tags.current.has(id)) {
        known.delete(id);
        sizes.current.delete(id);
      }
    if (moved > 0.15 && !still) invalidate();
  });
  return null;
}
