import { MapControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useCallback, useEffect, useRef, type ComponentRef } from 'react';
import { MathUtils, Spherical, Vector3, type OrthographicCamera } from 'three';
import type { Floor, Point, Room } from '../floor';
import type { Stage } from './stage';

/** The angle from which plans of buildings are drawn. */
const TILT = { azimuth: Math.PI / 4, polar: 0.95 };
const TOP = { azimuth: 0, polar: 0.02 };
const FAR = 60;
const [FARTHEST, CLOSEST] = [8, 190];
/** How long the tour stays with one room. */
const SHOT_SECONDS = 9;

export interface CameraOrder {
  kind: 'in' | 'out' | 'reset';
  /** Goes up with every press, so that the same button works twice. */
  count: number;
}
/** What lies over the picture at its edges, in pixels. */
export interface Inset {
  top: number;
  right: number;
  bottom: number;
}
interface Goal {
  target: Vector3;
  zoom: number;
  azimuth: number;
  polar: number;
}

const offset = new Spherical();
const place = new Vector3();

/** Shows the whole office, one room or one agent, and glides there. Whoever drags it is in charge. */
export function Camera({
  floor,
  above,
  room,
  order,
  selected,
  stage,
  still,
  tour,
  inset,
  onDrag,
}: {
  floor: Floor;
  above: boolean;
  room: Room | null;
  order: CameraOrder | null;
  selected: string | null;
  stage: Stage;
  still: boolean;
  /** Visits by itself the rooms in which somebody works. */
  tour: boolean;
  inset: Inset;
  onDrag: () => void;
}) {
  const controls = useRef<ComponentRef<typeof MapControls>>(null);
  const goal = useRef<Goal | null>(null);
  const first = useRef(true);
  const toured = useRef(0);
  /** Whether the camera goes along with the selected agent. */
  const follows = useRef(false);
  /** Whether a person has moved the camera, and what was shown when they did. */
  const held = useRef(false);
  const grabbed = useRef<{ from: Goal; goal: Goal | null; held: boolean } | null>(null);
  const asked = useRef('');
  const invalidate = useThree((state) => state.invalidate);
  const camera = useThree((state) => state.camera as OrthographicCamera);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const { top, right, bottom } = inset;
  const angle = above ? TOP : TILT;

  useEffect(() => {
    const now = [room?.id, selected, angle.polar].join();
    if (now !== asked.current) held.current = false;
    asked.current = now;
    // The office grows while people come in. That is no reason to take the camera from anybody.
    if (held.current) return;
    const window = { width, height, top, right, bottom };
    const body = selected === null ? undefined : stage.bodies.get(selected);
    const whole = fit(room ?? floor, angle, window);
    goal.current = body ? closeUp(body, whole, angle, window) : whole;
    follows.current = body !== undefined;
    invalidate();
  }, [floor, room, selected, stage, angle, width, height, top, right, bottom, invalidate]);

  useEffect(() => {
    if (!order) return;
    held.current = order.kind !== 'reset';
    if (order.kind === 'reset')
      goal.current = fit(floor, angle, { width, height, top, right, bottom });
    else {
      const now = goal.current ?? current(camera, controls.current?.target);
      const zoom = now.zoom * (order.kind === 'in' ? 1.35 : 1 / 1.35);
      goal.current = { ...now, zoom: MathUtils.clamp(zoom, FARTHEST, CLOSEST) };
    }
    invalidate();
    // Only a press moves the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);

  useEffect(() => {
    toured.current = 0;
    if (tour) invalidate();
  }, [tour, invalidate]);

  useFrame((state, delta) => {
    const map = controls.current;
    if (!map) return;
    const step = Math.min(delta, 0.05);
    if (tour && !still) {
      toured.current += step;
      const busy = floor.rooms.filter((r) => stage.lights.get(r.id)?.mood === 'active');
      const shots = [floor, ...busy];
      const shot = shots[Math.floor(toured.current / SHOT_SECONDS) % shots.length]!;
      const swing = {
        azimuth: TILT.azimuth + Math.sin(toured.current * 0.16) * 0.42,
        polar: TILT.polar + Math.sin(toured.current * 0.11) * 0.1,
      };
      goal.current = fit(shot, swing, { width, height, top, right, bottom });
      state.invalidate();
    }
    const view = state.camera as OrthographicCamera;
    const body = selected === null ? undefined : stage.bodies.get(selected);
    if (follows.current && body?.walk) {
      const to = goal.current ?? current(view, map.target);
      const window = { width, height, top, right, bottom };
      goal.current = { ...to, target: aim(head(body), to.zoom, to, window) };
    }
    if (!goal.current) return;
    const now = current(view, map.target);
    const to = goal.current;
    const reach = first.current || still ? 1 : 1 - Math.exp(-step * (tour ? 1.3 : 6));
    first.current = false;
    // The shorter way round.
    const turn =
      MathUtils.euclideanModulo(to.azimuth - now.azimuth + Math.PI, Math.PI * 2) - Math.PI;
    map.target.lerpVectors(now.target, to.target, reach);
    offset.set(FAR, MathUtils.lerp(now.polar, to.polar, reach), now.azimuth + turn * reach);
    view.position.copy(map.target).add(place.setFromSpherical(offset));
    view.zoom = MathUtils.lerp(now.zoom, to.zoom, reach);
    view.lookAt(map.target);
    view.updateProjectionMatrix();
    const left =
      map.target.distanceTo(to.target) +
      Math.abs(view.zoom - to.zoom) / to.zoom +
      Math.abs(offset.phi - to.polar) +
      Math.abs(turn * (1 - reach));
    if (left < 0.004) goal.current = null;
    else state.invalidate();
  }, -1);

  // Always the same function: with another one, the controls would let go in the middle of a drag.
  const onStart = useCallback(() => {
    grabbed.current = {
      from: current(camera, controls.current?.target),
      goal: goal.current,
      held: held.current,
    };
    goal.current = null;
    follows.current = false;
    held.current = true;
    onDrag();
  }, [camera, onDrag]);
  const onEnd = useCallback(() => {
    const now = current(camera, controls.current?.target);
    if (!grabbed.current) return;
    const { from, goal: wasGoingTo, held: wasHeld } = grabbed.current;
    const moved =
      now.target.distanceTo(from.target) +
      Math.abs(now.zoom - from.zoom) +
      Math.abs(now.azimuth - from.azimuth) +
      Math.abs(now.polar - from.polar);
    if (moved > 0.001) return;
    // A click on the floor is no drag, so the camera goes on to where it was going.
    held.current = wasHeld;
    goal.current ??= wasGoingTo;
    invalidate();
  }, [camera, invalidate]);
  return (
    <MapControls
      ref={controls}
      enableDamping={!still}
      dampingFactor={0.12}
      enableRotate={!above}
      minZoom={FARTHEST}
      maxZoom={CLOSEST}
      minPolarAngle={above ? 0 : 0.3}
      maxPolarAngle={above ? 0.05 : 1.25}
      onStart={onStart}
      onEnd={onEnd}
    />
  );
}

function current(camera: OrthographicCamera, target = new Vector3()): Goal {
  offset.setFromVector3(place.copy(camera.position).sub(target));
  return { target: target.clone(), zoom: camera.zoom, azimuth: offset.theta, polar: offset.phi };
}

interface Window extends Inset {
  width: number;
  height: number;
}
type Angle = Pick<Goal, 'azimuth' | 'polar'>;
const axesOf = ({ azimuth, polar }: Angle) => {
  const right = new Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth));
  const toEye = new Vector3().setFromSphericalCoords(1, polar, azimuth);
  return { right, toEye, up: new Vector3().crossVectors(toEye, right) };
};
/** Puts a point in the middle of what is free of panels, and the target on the floor. */
function aim(point: Vector3, zoom: number, angle: Angle, { top, right: side, bottom }: Window) {
  const { right, toEye, up } = axesOf(angle);
  const target = point
    .clone()
    .addScaledVector(right, side / 2 / zoom)
    .addScaledVector(up, (top - bottom) / 2 / zoom);
  // Slid along the line of sight, which changes nothing in the picture.
  return target.addScaledVector(toEye, -target.y / toEye.y);
}

/** The view in which the office, or one room, fills the window. */
function fit(
  box: Pick<Room, 'left' | 'right' | 'back' | 'front'>,
  angle: Angle,
  window: Window,
): Goal {
  const { right, up } = axesOf(angle);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const x of [box.left, box.right])
    for (const z of [box.back, box.front])
      for (const y of [-0.4, z === box.back || x === box.left ? 2.9 : 1.2]) {
        const corner = new Vector3(x, y, z);
        xs.push(corner.dot(right));
        ys.push(corner.dot(up));
      }
  const [minX, maxX] = [Math.min(...xs), Math.max(...xs)];
  const [minY, maxY] = [Math.min(...ys), Math.max(...ys)];
  const zoom = MathUtils.clamp(
    Math.min(
      (window.width - window.right - 80) / (maxX - minX),
      (window.height - window.top - window.bottom - 48) / (maxY - minY),
    ),
    FARTHEST,
    CLOSEST,
  );
  const middle = new Vector3()
    .addScaledVector(right, (minX + maxX) / 2)
    .addScaledVector(up, (minY + maxY) / 2);
  return { target: aim(middle, zoom, angle, window), zoom, ...angle };
}

const head = ({ x, z }: Point) => new Vector3(x, 0.8, z);
function closeUp(point: Point, whole: Goal, angle: Angle, window: Window) {
  const zoom = MathUtils.clamp(whole.zoom * 2.1, 60, 110);
  return { target: aim(head(point), zoom, angle, window), zoom, ...angle };
}
