import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  CatmullRomCurve3,
  Color,
  type InstancedMesh,
  Matrix4,
  Quaternion,
  TubeGeometry,
  Vector3,
} from 'three';
import type { MissionView } from '@missionglass/mission-model';
import { missionTable, type Floor } from '../floor';
import { Copies, type Copy } from './Copies';
import type { Palette } from './palette';
import type { Stage } from './stage';

const color = new Color();
const hidden = new Matrix4().makeScale(0, 0, 0);
const matrix = new Matrix4();
const point = new Vector3();

const heightOf = (from: Vector3, to: Vector3) => Math.min(2.2, 0.7 + from.distanceTo(to) * 0.13);

const MOST = 24;
const TRAIL = 16;
/** Messages on their way. Each is drawn once, when it is sent. */
export function Couriers({ stage, palette }: { stage: Stage; palette: Palette }) {
  const ref = useRef<InstancedMesh>(null);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < MOST; i++) {
      const flight = stage.flights[i];
      for (let j = 0; j < TRAIL; j++) {
        const index = i * TRAIL + j;
        const progress = flight ? flight.progress - j * 0.018 : -1;
        if (!flight || progress < 0 || progress > 1) {
          mesh.setMatrixAt(index, hidden);
          continue;
        }
        const eased = progress * progress * (3 - 2 * progress);
        point.lerpVectors(flight.from, flight.to, eased);
        point.y += Math.sin(eased * Math.PI) * heightOf(flight.from, flight.to);
        const size = j === 0 ? 0.1 : (1 - j / TRAIL) * 0.055;
        mesh.setMatrixAt(index, matrix.makeScale(size, size, size).setPosition(point));
        color.set(flight.color);
        if (palette.dark && j === 0) color.lerp(WHITE, 0.6);
        if (!palette.dark) color.multiplyScalar(0.6);
        mesh.setColorAt(index, color);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, MOST * TRAIL]}
      frustumCulled={false}
      raycast={() => null}
      renderOrder={5}
    >
      <sphereGeometry args={[1, 12, 8]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}
const WHITE = new Color('#ffffff');

/** Lines from the selected agent to everyone it has exchanged messages with in this mission. */
export function Connections({
  stage,
  palette,
  selected,
  partners,
}: {
  stage: Stage;
  palette: Palette;
  selected: string | null;
  partners: readonly string[];
}) {
  const version = useSyncExternalStore(stage.onWake, stage.getVersion);
  const key = partners.join('\n');
  const tubes = useMemo(() => {
    void version;
    const from = selected === null ? undefined : stage.find(selected);
    if (!from || !key) return [];
    return key.split('\n').flatMap((id) => {
      const to = stage.find(id);
      if (!to || to.look === 'absent') return [];
      const [a, b] = [from, to].map((body) => new Vector3(body.seat.x, 1.15, body.seat.z)) as [
        Vector3,
        Vector3,
      ];
      const steps = Array.from({ length: 13 }, (_, i) => {
        const at = new Vector3().lerpVectors(a, b, i / 12);
        at.y += Math.sin((i / 12) * Math.PI) * heightOf(a, b);
        return at;
      });
      return {
        id,
        color: to.outfit.glow,
        shape: new TubeGeometry(new CatmullRomCurve3(steps), 40, 0.014, 6),
      };
    });
  }, [stage, version, selected, key]);
  useEffect(() => () => tubes.forEach(({ shape }) => shape.dispose()), [tubes]);
  return tubes.map(({ id, shape, color: tone }) => (
    <mesh key={id} geometry={shape} raycast={() => null} renderOrder={4}>
      <meshBasicMaterial
        color={palette.dark ? tone : color.set(tone).multiplyScalar(0.55).getStyle()}
        transparent
        opacity={0.75}
        toneMapped={false}
      />
    </mesh>
  ));
}

const UP = new Vector3(0, 1, 0);
/** The mission as it stands, above the table: who takes part, and who has worked with whom. */
export function MissionMap({
  stage,
  floor,
  palette,
  view,
}: {
  stage: Stage;
  floor: Floor;
  palette: Palette;
  view: MissionView | null;
}) {
  const version = useSyncExternalStore(stage.onWake, stage.getVersion);
  const { nodes, links } = useMemo(() => {
    void version;
    const center = missionTable(floor);
    const here = view?.agents.flatMap((a) => stage.bodies.get(a.id) ?? []) ?? [];
    const places = new Map<string, Vector3>();
    if (stage.commander && view)
      places.set(stage.commander.id, new Vector3(center.x, 1.42, center.z));
    here.forEach((body, i) => {
      const angle = (i / here.length) * Math.PI * 2 + 0.5;
      places.set(
        body.id,
        new Vector3(center.x + Math.cos(angle) * 1.15, 1.08, center.z + Math.sin(angle) * 0.46),
      );
    });
    const toneOf = (id: string) => {
      const tone = stage.find(id)!.outfit;
      return palette.dark ? tone.glow : tone.main;
    };
    const nodes = [...places].map(([id, { x, y, z }]): Copy => ({
      at: [x, y, z],
      size: [0.13, 0.13, 0.13],
      color: toneOf(id),
    }));
    const links = (view?.edges ?? []).flatMap(({ from, to }) => {
      const [a, b] = [places.get(from), places.get(to)];
      if (!a || !b) return [];
      const along = b.clone().sub(a);
      const place = new Matrix4().compose(
        a.clone().add(b).multiplyScalar(0.5),
        new Quaternion().setFromUnitVectors(UP, along.clone().normalize()),
        new Vector3(0.012, along.length(), 0.012),
      );
      return [{ place, color: toneOf(from) }];
    });
    return { nodes, links };
  }, [stage, version, floor, view, palette]);
  return (
    <>
      <Copies items={nodes}>
        <sphereGeometry args={[0.5, 18, 12]} />
        <meshBasicMaterial toneMapped={false} />
      </Copies>
      {links.map(({ place, color: tone }, i) => (
        <mesh
          key={i}
          matrixAutoUpdate={false}
          raycast={() => null}
          ref={(mesh) => void mesh?.matrix.copy(place)}
        >
          <cylinderGeometry args={[0.5, 0.5, 1, 6]} />
          <meshBasicMaterial color={tone} transparent opacity={0.6} toneMapped={false} />
        </mesh>
      ))}
    </>
  );
}
