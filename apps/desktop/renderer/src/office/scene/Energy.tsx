import { useFrame } from '@react-three/fiber';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  AdditiveBlending,
  DoubleSide,
  Euler,
  InstancedBufferAttribute,
  Matrix4,
  NormalBlending,
  Quaternion,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  type InstancedMesh,
} from 'three';
import { ROOMS } from '../departments';
import type { Room } from '../floor';
import type { Palette } from './palette';
import type { Stage } from './stage';

/** The number by which the shader knows a room. */
export const ROOM_IDS: Room['id'][] = [
  ...ROOMS.map((room) => room.id),
  'mission',
  'cafe',
  'cinema',
];

/** What a lit surface shows. The numbers are used by the shader below. */
const KINDS = {
  strip: 0,
  pool: 1,
  code: 2,
  blueprint: 3,
  leds: 4,
  beam: 5,
  shield: 6,
  scan: 7,
  radar: 8,
  cell: 9,
  lamp: 10,
  table: 11,
  notes: 12,
  film: 13,
  cup: 14,
} as const;

export interface Lit {
  room: Room['id'];
  kind: keyof typeof KINDS;
  at: [x: number, y: number, z: number];
  size?: [x: number, y: number, z: number];
  /** Around x, y and z. */
  turn?: [x: number, y: number, z: number];
}

const vertexShader = /* glsl */ `
uniform vec4 lights[${ROOM_IDS.length}];
uniform vec2 clocks[${ROOM_IDS.length}];
attribute float room;
attribute float kind;
attribute float seed;
varying vec2 vUv;
varying vec4 vLight;
varying vec2 vClock;
varying float vKind;
varying float vSeed;
varying float vFacing;
void main() {
  int index = int(room + 0.5);
  vUv = uv;
  vLight = lights[index];
  vClock = clocks[index];
  vKind = kind;
  vSeed = seed;
  vec4 view = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vFacing = abs(normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal).z);
  gl_Position = projectionMatrix * view;
}`;

/**
 * Everything in a room that shines. `vLight` is the colour and level of the room, and `vClock.x` a
 * clock that stands still while nobody works there. So nothing moves in a room without a reason.
 */
const fragmentShader = /* glsl */ `
uniform float time;
uniform float strength;
uniform float glow;
uniform float pool;
varying vec2 vUv;
varying vec4 vLight;
varying vec2 vClock;
varying float vKind;
varying float vSeed;
varying float vFacing;

const float PI = 3.14159265;
float hash(float n) { return fract(sin(n * 91.345 + 13.7) * 47453.5453); }
float near(float value, float target, float width) {
  return 1.0 - smoothstep(width * 0.6, width, abs(value - target));
}
float frame(vec2 p, vec2 width) {
  vec2 d = min(p, 1.0 - p);
  return max(1.0 - smoothstep(width.x * 0.7, width.x, d.x), 1.0 - smoothstep(width.y * 0.7, width.y, d.y));
}
float lines(vec2 p, float rows, float moved) {
  float y = p.y * rows + moved;
  float row = floor(y);
  float inRow = fract(y);
  float start = 0.09 + floor(hash(row + vSeed * 57.0) * 3.0) * 0.08;
  float end = min(0.9, start + 0.2 + hash(row * 1.7 + vSeed * 31.0) * 0.5);
  return step(0.15, hash(row * 3.1 + vSeed)) * step(start, p.x) * step(p.x, end) * step(0.32, inRow) * step(inRow, 0.66);
}
float hexagons(vec2 p) {
  p = vec2(p.x, p.y * 1.1547);
  p.x += mod(floor(p.y), 2.0) * 0.5;
  p = abs(fract(p) - 0.5);
  return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0);
}
float hill(vec2 p, float high, float wide, float moved) {
  float x = p.x * wide + moved;
  float top = high + 0.07 * sin(x) + 0.035 * sin(x * 2.3 + 1.0);
  return smoothstep(top + 0.012, top, p.y);
}
/** Three scenes that nobody has filmed: a sunset, a flight past a planet, and a boat in the moonlight. */
vec3 film(vec2 p, float at) {
  float shot = mod(floor(at / 7.0), 3.0);
  float t = mod(at, 7.0);
  vec2 q = vec2((p.x - 0.5) * 1.8, p.y - 0.5);
  if (shot < 0.5) {
    vec3 sky = mix(vec3(1.0, 0.52, 0.2), vec3(0.28, 0.14, 0.42), smoothstep(0.2, 0.95, p.y));
    sky = mix(sky, vec3(1.0, 0.9, 0.55), smoothstep(0.17, 0.15, length(q - vec2(0.2, 0.06 - t * 0.02))));
    sky = mix(sky, vec3(0.46, 0.2, 0.32), hill(p, 0.42, 6.0, t * 0.12));
    sky = mix(sky, vec3(0.24, 0.1, 0.24), hill(p, 0.32, 8.0, 2.0 + t * 0.3));
    return mix(sky, vec3(0.07, 0.04, 0.1), hill(p, 0.2, 11.0, 5.0 + t * 0.7));
  }
  if (shot < 1.5) {
    vec2 cell = floor(vec2(p.x + t * 0.012, p.y) * vec2(46.0, 26.0));
    vec3 sky = vec3(0.02, 0.03, 0.09) + vec3(0.75) * step(0.965, hash(cell.x + cell.y * 53.0));
    vec2 o = q - vec2(0.36 - t * 0.02, 0.05);
    vec3 planet = mix(vec3(0.12, 0.3, 0.5), vec3(0.35, 0.85, 0.85), smoothstep(-0.2, 0.25, o.y - o.x));
    sky = mix(sky, planet, smoothstep(0.265, 0.25, length(o)));
    float ring = abs(length(vec2(o.x, (o.y + o.x * 0.25) * 4.2)) - 0.42);
    sky = mix(sky, vec3(1.0, 0.8, 0.5), smoothstep(0.035, 0.02, ring) * (1.0 - step(length(o), 0.25) * step(0.0, o.y + o.x * 0.25)));
    vec2 ship = q - vec2(-0.75 + t * 0.13, -0.18 + t * 0.03);
    sky = mix(sky, vec3(0.95), step(abs(ship.y), 0.035 * smoothstep(0.08, -0.08, ship.x)) * step(abs(ship.x), 0.08));
    return sky + vec3(0.2, 0.6, 1.0) * smoothstep(0.0, 1.0, 1.0 - abs(ship.y) * 45.0) * smoothstep(-0.4, -0.08, ship.x) * step(ship.x, -0.08);
  }
  vec3 night = mix(vec3(0.08, 0.2, 0.36), vec3(0.03, 0.05, 0.14), p.y);
  night = mix(night, vec3(1.0, 0.97, 0.85), smoothstep(0.115, 0.1, length(q - vec2(-0.3, 0.24))));
  float sea = 0.36 + 0.012 * sin(p.x * 30.0 + t * 2.0);
  float glint = step(0.62, fract(p.y * 24.0 + sin(p.x * 18.0 + t) * 0.3)) * smoothstep(0.24, 0.0, abs(q.x + 0.3));
  if (p.y < sea) night = vec3(0.03, 0.12, 0.2) + vec3(0.6, 0.62, 0.55) * glint;
  vec2 boat = q - vec2(-0.25 + t * 0.07, -0.11 + 0.01 * sin(t * 2.0));
  night = mix(night, vec3(0.02, 0.03, 0.05), step(abs(boat.y + 0.03), 0.028) * step(abs(boat.x), 0.13 + boat.y));
  return mix(night, vec3(0.95, 0.4, 0.35), step(0.0, boat.y) * step(0.01, boat.x) * step(boat.x, 0.13 * (1.0 - boat.y / 0.26)));
}
float is(float kind) { return step(abs(vKind - kind), 0.5); }

void main() {
  vec2 p = vUv;
  vec2 c = (p - 0.5) * 2.0;
  float d = length(c);
  float clock = vClock.x;
  float level = vLight.a;
  float dim = mix(0.35, 1.0, level);
  vec3 colour = vLight.rgb;
  float a = 0.0;

  if (is(0.0) > 0.5) a = mix(0.18, glow, level);
  else if (is(1.0) > 0.5) a = pow(max(0.0, 1.0 - d), 1.5) * level * pool;
  else if (is(2.0) > 0.5) {
    a = 0.07 + 0.6 * frame(p, vec2(0.012, 0.018));
    a = max(a, lines(p, 11.0, -clock * 1.1) * step(0.06, p.y) * step(p.y, 0.94) * 0.8) * dim;
  } else if (is(3.0) > 0.5) {
    vec2 grid = abs(fract(p * vec2(12.0, 8.0)) - 0.5);
    a = 0.05 + 0.16 * step(0.46, max(grid.x, grid.y)) + 0.6 * frame(p, vec2(0.01, 0.015));
    vec2 q = abs(p - vec2(0.36, 0.52));
    a = max(a, near(max(q.x * 1.2, q.y), 0.28, 0.014));
    a = max(a, near(length((p - vec2(0.72, 0.5)) * vec2(1.5, 1.0)), 0.2, 0.014));
    a = max(a, near(p.y, 0.52, 0.012) * step(0.12, p.x) * step(p.x, 0.86) * 0.8) * dim;
  } else if (is(4.0) > 0.5) {
    vec2 cell = floor(p * vec2(7.0, 18.0));
    vec2 q = abs(fract(p * vec2(7.0, 18.0)) - 0.5);
    float n = hash(cell.x + cell.y * 17.0 + vSeed * 91.0);
    float lit = step(0.42, hash(n * 57.0 + floor(clock * (1.0 + n * 3.0))));
    a = step(q.x, 0.24) * step(q.y, 0.2) * mix(0.1, mix(0.16, 1.0, lit), level);
  } else if (is(5.0) > 0.5) a = pow(1.0 - p.y, 1.6) * 0.34 * level * (0.4 + 0.6 * vFacing);
  else if (is(6.0) > 0.5) {
    float cells = 1.0 - smoothstep(0.03, 0.1, hexagons(vec2(p.x * 26.0, p.y * 9.0)));
    float wave = near(fract(p.y - clock * 0.22), 0.5, 0.16);
    a = (cells * (0.18 + 0.6 * wave) + pow(1.0 - vFacing, 2.0) * 0.5 + 0.03) * mix(0.25, 1.0, level);
  } else if (is(7.0) > 0.5) {
    float at = 0.5 + 0.46 * sin(clock * 1.5);
    float beam = near(p.y, at, 0.022) + 0.22 * smoothstep(0.22, 0.0, abs(p.y - at));
    a = (beam * level + 0.06 + pow(1.0 - vFacing, 2.0) * 0.32) * dim;
  } else if (is(8.0) > 0.5) {
    if (d > 1.0) discard;
    float angle = atan(c.y, c.x) / (2.0 * PI) + 0.5;
    float sweep = pow(fract(angle + clock * 0.16), 5.0);
    a = (near(d, 0.97, 0.03) + near(d, 0.66, 0.018) * 0.6 + near(d, 0.33, 0.018) * 0.6) * 0.8;
    a = max(a, sweep * 0.6 * level + 0.05) * dim;
  } else if (is(9.0) > 0.5) a = (0.13 + 0.85 * frame(p, vec2(0.06))) * dim;
  else if (is(10.0) > 0.5) {
    a = mix(0.1, 0.8 + 0.2 * sin(time * 3.4), vClock.y) * glow;
    colour = vSeed > 0.5 ? vec3(1.0, 0.72, 0.2) : vec3(1.0, 0.25, 0.22);
    colour = mix(vec3(0.5), colour, 0.25 + 0.75 * vClock.y);
  } else if (is(11.0) > 0.5) {
    if (d > 1.0) discard;
    float angle = atan(c.y, c.x);
    float ticks = step(0.86, d) * step(d, 0.93) * step(0.55, fract(angle * 36.0 / PI));
    a = near(d, 0.975, 0.02) + ticks * 0.5 + near(d, 0.6, 0.008) * 0.5 + near(d, 0.3, 0.008) * 0.4;
    a = (a + 0.1 * (1.0 - d)) * mix(0.3, 1.0, level);
  } else if (is(13.0) > 0.5) {
    // Bars above and below, as in every cinema.
    float inside = step(0.07, p.y) * step(p.y, 0.93);
    colour = film(p, clock) * inside;
    a = level > 0.3 ? smoothstep(0.3, 0.9, level) : 0.0;
    float edge = frame(p, vec2(0.006, 0.01)) * 0.35;
    colour = mix(colour, vLight.rgb, edge);
    a = max(a, edge);
  } else if (is(14.0) > 0.5) {
    vec2 q = p - vec2(0.46, 0.36);
    float body = step(abs(q.y), 0.17) * step(abs(q.x), 0.2 - 0.05 * smoothstep(0.0, -0.17, q.y));
    float handle = near(length((q - vec2(0.2, 0.02)) * vec2(1.0, 0.85)), 0.085, 0.022) * step(0.19, q.x);
    float plate = step(abs(q.y + 0.215), 0.014) * step(abs(q.x), 0.28);
    float steam = 0.0;
    for (int i = 0; i < 3; i++) {
      float x = (float(i) - 1.0) * 0.12 + 0.022 * sin(p.y * 22.0 - clock * 2.4 + float(i));
      steam = max(steam, near(q.x, x, 0.018) * smoothstep(0.22, 0.28, q.y) * smoothstep(0.52, 0.36, q.y));
    }
    a = max(max(body, handle), max(plate, steam * 0.7)) * mix(0.35, 0.95, level);
    a = max(a, 0.4 * frame(p, vec2(0.016)));
  } else {
    // Cards on a plan, in four columns.
    vec2 cell = floor(p * vec2(4.0, 5.0));
    vec2 q = abs(fract(p * vec2(4.0, 5.0)) - 0.5);
    float there = step(0.42, hash(cell.x * 3.7 + cell.y * 11.3 + vSeed * 17.0));
    a = 0.05 + 0.6 * frame(p, vec2(0.012, 0.02));
    a = max(a, there * step(q.x, 0.38) * step(q.y, 0.3) * 0.55) * dim;
  }
  a = clamp(a * strength, 0.0, 1.0);
  gl_FragColor = vec4(colour, a);
  #include <colorspace_fragment>
}`;

const Shared = createContext<ShaderMaterial | null>(null);

/** One material for all of them, so a room that wakes up only changes a few numbers. */
export function EnergyField({
  stage,
  palette,
  children,
}: {
  stage: Stage;
  palette: Palette;
  children: ReactNode;
}) {
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          time: { value: 0 },
          strength: { value: palette.dark ? 1 : 1.15 },
          // Faces that lie behind one another add up in the dark.
          glow: { value: palette.dark ? 0.5 : 1 },
          pool: { value: palette.dark ? 0.24 : 0.42 },
          lights: { value: ROOM_IDS.map(() => new Vector4(1, 1, 1, 0)) },
          clocks: { value: ROOM_IDS.map(() => new Vector2()) },
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        // Light adds up in the dark. On a white floor it would vanish.
        blending: palette.dark ? AdditiveBlending : NormalBlending,
      }),
    [palette],
  );
  useLayoutEffect(() => () => material.dispose(), [material]);
  const ref = useRef(material);
  useLayoutEffect(() => {
    ref.current = material;
  }, [material]);
  useFrame(() => {
    const { lights, clocks, time } = ref.current.uniforms;
    time!.value = stage.time;
    ROOM_IDS.forEach((id, i) => {
      const light = stage.lights.get(id);
      if (!light) return;
      const { r, g, b } = light.color;
      const shade = palette.dark ? 1 : 0.62;
      (lights!.value as Vector4[])[i]!.set(r * shade, g * shade, b * shade, light.level);
      (clocks!.value as Vector2[])[i]!.set(light.clock, light.alarm);
    });
  });
  return <Shared.Provider value={material}>{children}</Shared.Provider>;
}

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const euler = new Euler();
const scale = new Vector3();

/** Lit surfaces of one shape. The child is the shape. */
export function Energy({
  items,
  children,
  order = 1,
}: {
  items: readonly Lit[];
  children: ReactNode;
  order?: number;
}) {
  const material = useContext(Shared)!;
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const numbers = (of: (item: Lit, index: number) => number) =>
      new InstancedBufferAttribute(new Float32Array(items.map(of)), 1);
    items.forEach(({ at, size = [1, 1, 1], turn = [0, 0, 0] }, index) =>
      mesh.setMatrixAt(
        index,
        matrix.compose(
          position.set(...at),
          rotation.setFromEuler(euler.set(...turn)),
          scale.set(...size),
        ),
      ),
    );
    mesh.instanceMatrix.needsUpdate = true;
    mesh.geometry.setAttribute(
      'room',
      numbers((item) => ROOM_IDS.indexOf(item.room)),
    );
    mesh.geometry.setAttribute(
      'kind',
      numbers((item) => KINDS[item.kind]),
    );
    mesh.geometry.setAttribute(
      'seed',
      numbers((item, index) =>
        item.kind === 'lamp' ? Number(item.room === 'mission') : (index * 0.37) % 1,
      ),
    );
  }, [items]);
  if (items.length === 0) return null;
  return (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[undefined, undefined, items.length]}
      material={material}
      frustumCulled={false}
      raycast={() => null}
      renderOrder={order}
    >
      {children}
    </instancedMesh>
  );
}
