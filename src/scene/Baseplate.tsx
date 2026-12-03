import React, { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { BRICK_METRICS, BRICK_PALETTE, getPlasticMaterial, getSharedStudGeometry } from './materials';

export type BaseplateTheme = 'yellow' | 'blue' | 'cream';

interface BaseplateProps {
  theme: BaseplateTheme;
  cols?: number;
  rows?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
}

const THEME_HEX: Record<BaseplateTheme, string> = {
  yellow: BRICK_PALETTE.baseYellow,
  blue: BRICK_PALETTE.baseBlue,
  cream: BRICK_PALETTE.cream,
};

/**
 * Full 3D studded LEGO-inspired baseplate rendered with a single InstancedMesh
 * for all studs so hundreds of real 3D cylinders render in 1 draw call.
 */
export const Baseplate: React.FC<BaseplateProps> = ({
  theme,
  cols = 28,
  rows = 18,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
}) => {
  const instancedRef = useRef<THREE.InstancedMesh>(null);
  const count = cols * rows;
  const colorHex = THEME_HEX[theme];

  const material = useMemo(
    () => getPlasticMaterial(colorHex, { roughness: 0.32, clearcoat: 0.28 }),
    [colorHex],
  );

  const studGeometry = useMemo(() => getSharedStudGeometry(), []);

  useLayoutEffect(() => {
    const mesh = instancedRef.current;
    if (!mesh) return;

    const dummy = new THREE.Object3D();
    const halfW = (cols - 1) * BRICK_METRICS.studPitch * 0.5;
    const halfH = (rows - 1) * BRICK_METRICS.studPitch * 0.5;
    let index = 0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        dummy.position.set(
          c * BRICK_METRICS.studPitch - halfW,
          BRICK_METRICS.studHeight * 0.5,
          r * BRICK_METRICS.studPitch - halfH,
        );
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(index++, dummy.matrix);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [cols, rows]);

  const plateWidth = cols * BRICK_METRICS.studPitch + 0.4;
  const plateDepth = rows * BRICK_METRICS.studPitch + 0.4;
  const plateThickness = 0.24;

  return (
    <group position={position} rotation={rotation}>
      {/* Solid baseplate slab */}
      <mesh
        position={[0, -plateThickness * 0.5, 0]}
        receiveShadow
        material={material}
      >
        <boxGeometry args={[plateWidth, plateThickness, plateDepth]} />
      </mesh>

      {/* Instanced 3D cylindrical studs */}
      <instancedMesh
        ref={instancedRef}
        args={[studGeometry, material, count]}
        castShadow
        receiveShadow
      />
    </group>
  );
};
