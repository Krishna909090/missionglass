import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Color, Euler, Matrix4, Quaternion, Vector3, type InstancedMesh } from 'three';

export interface Copy {
  at: [x: number, y: number, z: number];
  size?: [x: number, y: number, z: number];
  /** Around the upright axis. */
  turn?: number;
  tilt?: number;
  color?: string;
}

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const euler = new Euler();
const scale = new Vector3();
const color = new Color();

/** Many things of one shape, drawn in one step. Its children are the shape and the material. */
export function Copies({
  items,
  children,
  casts = false,
  receives = false,
}: {
  items: readonly Copy[];
  children: ReactNode;
  casts?: boolean;
  receives?: boolean;
}) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach(({ at, size = [1, 1, 1], turn = 0, tilt = 0, color: tone }, index) => {
      matrix.compose(
        position.set(...at),
        rotation.setFromEuler(euler.set(tilt, turn, 0, 'YXZ')),
        scale.set(...size),
      );
      mesh.setMatrixAt(index, matrix);
      if (tone) mesh.setColorAt(index, color.set(tone));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);
  if (items.length === 0) return null;
  return (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[undefined, undefined, items.length]}
      castShadow={casts}
      receiveShadow={receives}
    >
      {children}
    </instancedMesh>
  );
}
