import { useFrame, type ThreeEvent } from '@react-three/fiber';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  Matrix4,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type InstancedMesh,
  type Mesh,
  type ShaderMaterial,
} from 'three';
import { LOOK_TONES, type Look } from '../look';
import { TABLE } from './Building';
import type { Palette } from './palette';
import { band, bodyGear, emblem, eyes, headGear, ROLES, torsoShape } from './heroes';
import type { Role } from '../suits';
import type { Part } from './rig';
import { fragmentShader, screenMode, vertexShader } from './screens';
import type { Body, Stage } from './stage';

/** The colours of states, as in the rest of the app. */
const TONES: Record<string, [dark: string, light: string]> = {
  working: ['#58c7b5', '#0b7567'],
  communicating: ['#74b0f4', '#1f66b8'],
  waiting: ['#e3ae4b', '#b97a08'],
  failed: ['#f07b78', '#cf3c39'],
  completed: ['#7cc48a', '#2f8a47'],
  thinking: ['#b3a3f0', '#6447c4'],
};
export const toneOf = (look: Look, palette: Palette) =>
  TONES[LOOK_TONES[look]]?.[palette.dark ? 0 : 1] ?? (palette.dark ? '#84919c' : '#8b99a3');

/** Which joints each shape is drawn at, and what of the outfit colours it. */
const SHAPES = {
  head: { joints: ['head'], tone: 'main' },
  visor: { joints: ['visor'], tone: 'visor' },
  eyes: { joints: ['visor'], tone: 'glow' },
  emblem: { joints: ['badge'], tone: 'glow' },
  neck: { joints: ['neck'], tone: 'trim' },
  torso: { joints: ['torso'], tone: 'main' },
  pelvis: { joints: ['pelvis'], tone: 'trim' },
  upperArm: { joints: ['upperArmL', 'upperArmR'], tone: 'trim' },
  foreArm: { joints: ['foreArmL', 'foreArmR'], tone: 'main' },
  hand: { joints: ['handL', 'handR'], tone: 'trim' },
  thigh: { joints: ['thighL', 'thighR'], tone: 'trim' },
  shin: { joints: ['shinL', 'shinR'], tone: 'main' },
  shoe: { joints: ['shoeL', 'shoeR'], tone: 'trim' },
} as const satisfies Record<
  string,
  { joints: readonly Part[]; tone: 'main' | 'trim' | 'glow' | 'visor' }
>;
type Shape = keyof typeof SHAPES;
const ORDER = Object.keys(SHAPES) as Shape[];
type Slot = `${Role}/${'head' | 'torso'}`;

const color = new Color();
const other = new Color();
const hidden = new Matrix4().makeScale(0, 0, 0);
const matrix = new Matrix4();
const place = new Vector3();

export interface CrewProps {
  stage: Stage;
  palette: Palette;
  /** The agents that the filters leave. Everybody else is there, but faint. */
  shown: ReadonlySet<string>;
  selected: string | null;
  /** For how many characters there is room. */
  size: number;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

/** All characters. However many there are, each shape is drawn in one step. */
export function Crew({ stage, palette, shown, selected, size, onSelect, onHover }: CrewProps) {
  const version = useSyncExternalStore(stage.onWake, stage.getVersion);
  const drawn = useRef(new Map<Shape | Slot, InstancedMesh>());
  const keep = useCallback((name: Shape | Slot, mesh: InstancedMesh) => {
    const all = drawn.current;
    all.set(name, mesh);
    return () => void all.delete(name);
  }, []);
  const targets = useRef<InstancedMesh>(null);
  const folders = useRef<InstancedMesh>(null);
  const cups = useRef<InstancedMesh>(null);
  const order = useRef<Body[]>([]);

  useLayoutEffect(() => {
    order.current = stage.everybody();
    order.current.forEach((body, index) => {
      const { look, outfit } = body;
      const isPerson = body === stage.commander;
      const faint = !isPerson && !shown.has(body.id);
      // Whoever sends no signal, or was stopped, loses the colour of the suit.
      const dead = look === 'stopped' || look === 'quiet' || look === 'unknown' ? 0.92 : 0;
      const lit =
        isPerson || (dead === 0 && look !== 'resting') ? 1 : look === 'resting' ? 0.45 : 0.08;
      const mixed = (tone: string) => {
        color.set(tone);
        if (dead > 0) color.lerp(other.set(palette.dark ? '#4a545d' : '#9aa5ad'), dead);
        if (faint) color.lerp(other.set(palette.floor), 0.85);
        return color;
      };
      const glow = () => {
        mixed(look === 'failed' ? '#ff5a55' : outfit.glow);
        return color.lerp(other.set('#0d1216'), 1 - lit);
      };
      for (const shape of ORDER) {
        const mesh = drawn.current.get(shape);
        if (!mesh) continue;
        const { joints, tone } = SHAPES[shape];
        if (tone === 'glow') glow();
        else if (tone === 'visor') color.set(isPerson ? outfit.main : '#0c1116');
        else mixed(outfit[tone]);
        for (let j = 0; j < joints.length; j++) mesh.setColorAt(index * joints.length + j, color);
      }
      mixed(outfit.main);
      for (const part of ['head', 'torso'] as const)
        drawn.current.get(`${outfit.role}/${part}`)?.setColorAt(index, color);
      body.settled = false;
    });
    for (const mesh of drawn.current.values())
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    stage.wake();
  }, [stage, version, shown, palette, size]);

  useFrame(() => {
    const bodies = order.current;
    for (const shape of ORDER) {
      const mesh = drawn.current.get(shape);
      if (!mesh) continue;
      const { joints } = SHAPES[shape];
      for (let i = 0; i < size; i++) {
        const body = bodies[i];
        const there =
          body && body.look !== 'absent' && !(shape === 'eyes' && body === stage.commander);
        joints.forEach((part, j) =>
          mesh.setMatrixAt(
            i * joints.length + j,
            there ? body.rig.parts[part].matrixWorld : hidden,
          ),
        );
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const role of ROLES)
      for (const part of ['head', 'torso'] as const) {
        const mesh = drawn.current.get(`${role}/${part}`);
        if (!mesh) continue;
        let worn = false;
        for (let i = 0; i < size; i++) {
          const body = bodies[i];
          const wears = body?.outfit.role === role && body.look !== 'absent';
          worn ||= wears;
          mesh.setMatrixAt(i, wears ? body.rig.parts[part].matrixWorld : hidden);
        }
        mesh.visible = worn;
        mesh.instanceMatrix.needsUpdate = true;
      }
    for (let i = 0; i < size; i++) {
      const body = bodies[i];
      targets.current?.setMatrixAt(
        i,
        body?.desk ? matrix.makeTranslation(body.x, body.walk ? 0.9 : 0.8, body.z) : hidden,
      );
      folders.current?.setMatrixAt(
        i,
        body?.carries && body.walk ? matrix.copy(body.rig.parts.handR.matrixWorld) : hidden,
      );
    }
    for (let i = 0; i < size; i++) {
      const body = bodies[i];
      if (body?.spot?.room === 'cafe' && !body.walk) {
        // Held upright, whatever the hand does.
        place.setFromMatrixPosition(body.rig.parts.handR.matrixWorld);
        matrix.makeTranslation(place.x, place.y + 0.05, place.z);
        cups.current?.setMatrixAt(i, matrix);
      } else cups.current?.setMatrixAt(i, hidden);
    }
    if (cups.current) cups.current.instanceMatrix.needsUpdate = true;
    if (targets.current) {
      targets.current.instanceMatrix.needsUpdate = true;
      targets.current.computeBoundingSphere();
    }
    if (folders.current) folders.current.instanceMatrix.needsUpdate = true;
  });

  const at = (event: ThreeEvent<MouseEvent>) =>
    event.instanceId === undefined ? undefined : order.current[event.instanceId];
  const suit = <meshStandardMaterial roughness={0.36} metalness={palette.dark ? 0.35 : 0.2} />;
  const cloth = <meshStandardMaterial roughness={0.62} metalness={0.1} />;
  const shine = <meshBasicMaterial toneMapped={false} side={DoubleSide} />;

  return (
    <group key={size}>
      <Limb name="head" casts size={size} keep={keep}>
        <Ball size={[0.16, 0.194, 0.17]} />
        {suit}
      </Limb>
      <Limb name="visor" size={size} keep={keep}>
        <Made shape={visor} />
        <meshStandardMaterial roughness={0.1} metalness={0.5} side={DoubleSide} />
      </Limb>
      <Limb name="eyes" size={size} keep={keep}>
        <Made shape={eyes} />
        {shine}
      </Limb>
      <Limb name="emblem" size={size} keep={keep}>
        <Made shape={emblem} />
        {shine}
      </Limb>
      <Limb name="neck" size={size} keep={keep}>
        <cylinderGeometry args={[0.06, 0.07, 0.12, 14]} />
        {cloth}
      </Limb>
      <Limb name="torso" casts size={size} keep={keep}>
        <Made shape={torsoShape} />
        <meshStandardMaterial roughness={0.4} metalness={0.25} vertexColors />
      </Limb>
      <Limb name="pelvis" casts size={size} keep={keep}>
        <Ball size={[0.168, 0.12, 0.13]} />
        {cloth}
      </Limb>
      <Limb name="upperArm" casts size={size} keep={keep}>
        <capsuleGeometry args={[0.058, 0.2, 5, 12]} />
        {cloth}
      </Limb>
      <Limb name="foreArm" casts size={size} keep={keep}>
        <cylinderGeometry args={[0.064, 0.05, 0.25, 14]} />
        {suit}
      </Limb>
      <Limb name="hand" size={size} keep={keep}>
        <Ball size={[0.045, 0.06, 0.05]} />
        {cloth}
      </Limb>
      <Limb name="thigh" casts size={size} keep={keep}>
        <capsuleGeometry args={[0.078, 0.28, 5, 12]} />
        {cloth}
      </Limb>
      <Limb name="shin" casts size={size} keep={keep}>
        <cylinderGeometry args={[0.082, 0.062, 0.36, 14]} />
        {suit}
      </Limb>
      <Limb name="shoe" size={size} keep={keep}>
        <Ball size={[0.066, 0.046, 0.122]} />
        {cloth}
      </Limb>
      {ROLES.flatMap((role) =>
        (['head', 'torso'] as const).map((place) => (
          <Limb key={`${role}/${place}`} name={`${role}/${place}`} casts size={size} keep={keep}>
            <Gear role={role} place={place} />
            <meshStandardMaterial
              roughness={0.36}
              metalness={palette.dark ? 0.4 : 0.2}
              side={DoubleSide}
              vertexColors
            />
          </Limb>
        )),
      )}
      <instancedMesh
        ref={folders}
        args={[undefined, undefined, size]}
        frustumCulled={false}
        castShadow
        raycast={() => null}
      >
        <boxGeometry args={[0.3, 0.03, 0.22]} />
        <meshBasicMaterial color={palette.dark ? '#bff1ff' : '#2f7f99'} toneMapped={false} />
      </instancedMesh>
      <instancedMesh
        ref={cups}
        args={[undefined, undefined, size]}
        frustumCulled={false}
        castShadow
        raycast={() => null}
      >
        <cylinderGeometry args={[0.052, 0.042, 0.12, 16]} />
        <meshStandardMaterial color="#f4f6f7" roughness={0.4} />
      </instancedMesh>
      <instancedMesh
        ref={targets}
        args={[undefined, undefined, size]}
        visible={false}
        onClick={(event) => {
          event.stopPropagation();
          // The end of a drag is no click.
          const chosen = event.delta < 5 ? at(event) : undefined;
          if (chosen) onSelect(chosen.id);
        }}
        onPointerMove={(event) => {
          event.stopPropagation();
          onHover(at(event)?.id ?? null);
        }}
        onPointerOut={() => onHover(null)}
      >
        <boxGeometry args={[0.8, 1.6, 0.7]} />
      </instancedMesh>
      <Marks stage={stage} palette={palette} version={version} selected={selected} size={size} />
    </group>
  );
}

/** One shape for all characters. Its children are the shape and the material. */
function Limb({
  name,
  size,
  casts = false,
  keep,
  children,
}: {
  name: Shape | Slot;
  size: number;
  casts?: boolean;
  keep: (name: Shape | Slot, mesh: InstancedMesh) => () => void;
  children: ReactNode;
}) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => (ref.current ? keep(name, ref.current) : undefined), [keep, name]);
  const count = size * (name in SHAPES ? SHAPES[name as Shape].joints.length : 1);
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, count]}
      castShadow={casts}
      frustumCulled={false}
      raycast={() => null}
    >
      {children}
    </instancedMesh>
  );
}

const visor = () => band([-1.12, 1.12], [1.2, 1.86], [0.164, 0.197, 0.132]);

/** A shape that is worked out once and given back when nobody draws it. */
function Made({ shape }: { shape: () => BufferGeometry }) {
  const geometry = useMemo(() => shape(), [shape]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <primitive object={geometry} attach="geometry" />;
}
function Gear({ role, place }: { role: Role; place: 'head' | 'torso' }) {
  const geometry = useMemo(
    () => (place === 'head' ? headGear(role) : bodyGear(role)),
    [role, place],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <primitive object={geometry} attach="geometry" />;
}
function Ball({ size: [x, y, z] }: { size: [x: number, y: number, z: number] }) {
  const geometry = useMemo(() => new SphereGeometry(1, 24, 16).scale(x, y, z), [x, y, z]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <primitive object={geometry} attach="geometry" />;
}

/** The screen of each desk, the light below it, and the ring around whoever is selected. */
function Marks({
  stage,
  palette,
  version,
  selected,
  size,
}: Pick<CrewProps, 'stage' | 'palette' | 'selected' | 'size'> & { version: number }) {
  const screens = useRef<InstancedMesh>(null);
  const pools = useRef<InstancedMesh>(null);
  const material = useRef<ShaderMaterial>(null);
  const ring = useRef<Mesh>(null);
  const uniforms = useMemo(
    () => ({ time: { value: 0 }, glass: { value: new Color() }, strength: { value: 1 } }),
    [],
  );
  const attributes = useMemo(
    () => ({
      tone: new InstancedBufferAttribute(new Float32Array(size * 3), 3),
      mode: new InstancedBufferAttribute(new Float32Array(size), 1),
      seed: new InstancedBufferAttribute(new Float32Array(size), 1),
    }),
    [size],
  );

  useEffect(() => {
    const mesh = screens.current;
    if (!mesh || !pools.current) return;
    if (material.current) {
      (material.current.uniforms.glass!.value as Color).set(palette.screen);
      material.current.uniforms.strength!.value = palette.dark ? 1.15 : 1.5;
    }
    const bodies = [...stage.bodies.values()];
    for (let i = 0; i < size; i++) {
      const body = bodies[i];
      if (!body) {
        mesh.setMatrixAt(i, hidden);
        pools.current.setMatrixAt(i, hidden);
        continue;
      }
      const { look } = body;
      const desk = body.desk!;
      const mode = screenMode(look);
      matrix.makeRotationX(-0.1).setPosition(desk.x, TABLE.y + 0.36, desk.z + TABLE.z + 0.14);
      mesh.setMatrixAt(i, matrix);
      // Screens are light sources, so they keep the brighter tones in both themes.
      color.set(toneOf(look, { ...palette, dark: true }));
      attributes.tone.setXYZ(i, color.r, color.g, color.b);
      attributes.mode.setX(i, mode);
      attributes.seed.setX(i, body.seed);
      pools.current.setMatrixAt(
        i,
        mode === 0
          ? hidden
          : matrix.makeRotationX(-Math.PI / 2).setPosition(desk.x, 0.022, desk.z + 0.35),
      );
      pools.current.setColorAt(i, color.set(toneOf(look, palette)));
    }
    mesh.instanceMatrix.needsUpdate = true;
    pools.current.instanceMatrix.needsUpdate = true;
    if (pools.current.instanceColor) pools.current.instanceColor.needsUpdate = true;
    for (const attribute of Object.values(attributes)) attribute.needsUpdate = true;
    stage.wake();
  }, [stage, version, palette, size, attributes]);

  useFrame(() => {
    if (material.current) material.current.uniforms.time!.value = stage.time;
    const body = selected === null ? undefined : stage.bodies.get(selected);
    if (ring.current) {
      ring.current.visible = body !== undefined;
      if (body)
        ring.current.position.set(body.x, 0.03, body.z + (body.walk || body.spot ? 0 : 0.3));
    }
  });

  return (
    <>
      <instancedMesh
        key={`pools/${size}`}
        ref={pools}
        args={[undefined, undefined, size]}
        frustumCulled={false}
        raycast={() => null}
      >
        <planeGeometry args={[2.0, 2.0]} />
        <Glow opacity={palette.dark ? 0.34 : 0.3} />
      </instancedMesh>
      <instancedMesh
        key={`screens/${size}`}
        ref={screens}
        args={[undefined, undefined, size]}
        frustumCulled={false}
        raycast={() => null}
        renderOrder={2}
      >
        <planeGeometry args={[0.86, 0.46]}>
          <primitive attach="attributes-tone" object={attributes.tone} />
          <primitive attach="attributes-mode" object={attributes.mode} />
          <primitive attach="attributes-seed" object={attributes.seed} />
        </planeGeometry>
        <shaderMaterial
          ref={material}
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          uniforms={uniforms}
          transparent
          side={DoubleSide}
        />
      </instancedMesh>
      <mesh ref={ring} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.92, 0.97, 64]} />
        <meshBasicMaterial color={palette.dark ? '#ffffff' : '#0b7567'} toneMapped={false} />
      </mesh>
    </>
  );
}

const soft = {
  vertexShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
void main() {
  vUv = uv;
  vColor = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`,
  fragmentShader: /* glsl */ `
uniform float opacity;
varying vec2 vUv;
varying vec3 vColor;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  gl_FragColor = vec4(vColor, opacity * pow(max(0.0, 1.0 - d), 1.6));
  #include <colorspace_fragment>
}`,
};
/** Light that a screen throws on the floor. */
function Glow({ opacity }: { opacity: number }) {
  const uniforms = useMemo(() => ({ opacity: { value: opacity } }), [opacity]);
  return (
    <shaderMaterial key={opacity} {...soft} uniforms={uniforms} transparent depthWrite={false} />
  );
}
