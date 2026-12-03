import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { ContactShadows, PerspectiveCamera, RoundedBox, useTexture, View } from '@react-three/drei';
import * as THREE from 'three';
import { BRICK_PALETTE, getPlasticMaterial, getSharedStudGeometry } from './materials';
import { StudioLights } from './StudioLights';
import { useSessionStore } from '../state/session';
import { useWebGLSupport } from './webglSupport';
import type { FrameManifestItem } from '../types/frame';

interface FramePedestalProps {
  frame: FrameManifestItem;
  selected?: boolean;
  hovered?: boolean;
  standColor?: 'red' | 'yellow' | 'blue' | 'green' | 'cream';
  className?: string;
}

interface PedestalSceneProps {
  frame: FrameManifestItem;
  selected: boolean;
  hovered: boolean;
  standColorHex: string;
  reducedMotion: boolean;
}

const FramePlane: React.FC<{ frame: FrameManifestItem; selected: boolean; hovered: boolean; reducedMotion: boolean }> = ({
  frame,
  selected,
  hovered,
  reducedMotion,
}) => {
  const texture = useTexture(frame.thumbnail ?? frame.src);
  const groupRef = useRef<THREE.Group>(null);
  const liftY = useRef(0);
  const rotY = useRef(0);

  useEffect(() => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
  }, [texture]);

  // Fit original aspect ratio cleanly into a 2.1 unit tall display box
  const { planeW, planeH } = useMemo(() => {
    const aspect = frame.width / frame.height;
    const maxH = 2.05;
    const maxW = 1.65;
    let h = maxH;
    let w = h * aspect;
    if (w > maxW) {
      w = maxW;
      h = w / aspect;
    }
    return { planeW: w, planeH: h };
  }, [frame.width, frame.height]);

  useFrame((_, delta) => {
    const g = groupRef.current;
    if (!g) return;
    const targetY = selected ? 0.24 : hovered ? 0.14 : 0;
    const targetRot = reducedMotion ? 0 : selected ? 0.08 : hovered ? -0.06 : 0;
    if (reducedMotion) {
      liftY.current = targetY;
      rotY.current = 0;
    } else {
      const k = Math.min(1, delta * 12);
      liftY.current = THREE.MathUtils.lerp(liftY.current, targetY, k);
      rotY.current = THREE.MathUtils.lerp(rotY.current, targetRot, k);
    }
    g.position.y = 0.22 + liftY.current;
    g.rotation.y = rotY.current;
  });

  return (
    <group ref={groupRef} position={[0, 0.22, 0.08]}>
      {/* Neutral paper backing visible only behind transparent slots for clear preview */}
      <mesh position={[0, 0, -0.015]} castShadow>
        <planeGeometry args={[planeW * 0.99, planeH * 0.99]} />
        <meshStandardMaterial color="#E9EDF2" roughness={0.9} />
      </mesh>
      {/* Original frame PNG rendered front-facing without toneMapping distortion */}
      <mesh position={[0, 0, 0]}>
        <planeGeometry args={[planeW, planeH]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} />
      </mesh>
    </group>
  );
};

const PedestalScene: React.FC<PedestalSceneProps> = ({
  frame,
  selected,
  hovered,
  standColorHex,
  reducedMotion,
}) => {
  const standMat = useMemo(
    () =>
      getPlasticMaterial(selected ? BRICK_PALETTE.red : standColorHex, {
        roughness: 0.26,
        clearcoat: 0.4,
      }),
    [selected, standColorHex],
  );
  const accentMat = useMemo(
    () => getPlasticMaterial(BRICK_PALETTE.yellow, { roughness: 0.24, clearcoat: 0.42 }),
    [],
  );
  const studGeo = useMemo(() => getSharedStudGeometry(), []);

  return (
    <group position={[0, -0.15, 0]}>
      {/* Brick display pedestal base */}
      <group position={[0, -1.0, 0]}>
        <RoundedBox
          args={[2.25, 0.44, 1.35]}
          radius={0.07}
          smoothness={3}
          castShadow
          receiveShadow
          material={standMat}
        />
        {/* Front and side studs on the pedestal */}
        {[-0.75, 0, 0.75].map((x) => (
          <mesh
            key={`ped-stud-${x}`}
            position={[x, 0.28, 0.42]}
            scale={[0.72, 0.85, 0.72]}
            geometry={studGeo}
            material={selected ? accentMat : standMat}
            castShadow
          />
        ))}
        {/* Back support brick spine holding the frame upright */}
        <RoundedBox
          args={[0.55, 1.35, 0.34]}
          radius={0.05}
          smoothness={2}
          position={[0, 0.85, -0.32]}
          castShadow
          material={standMat}
        />
      </group>

      <Suspense fallback={null}>
        <FramePlane
          frame={frame}
          selected={selected}
          hovered={hovered}
          reducedMotion={reducedMotion}
        />
      </Suspense>

      <ContactShadows position={[0, -1.24, 0]} opacity={0.4} scale={4.5} blur={2} far={3} />
    </group>
  );
};

/**
 * Physical 3D brick display stand presenting an original frame PNG asset.
 */
export const FramePedestal: React.FC<FramePedestalProps> = ({
  frame,
  selected = false,
  hovered = false,
  standColor = 'yellow',
  className = 'h-56 w-full',
}) => {
  const reducedMotion = useSessionStore((s) => s.reducedMotion);
  const webglAvailable = useWebGLSupport();

  if (!webglAvailable) {
    return (
      <div className={`flex flex-col items-center justify-center p-2 ${className}`}>
        <img
          src={frame.thumbnail ?? frame.src}
          alt={frame.name}
          className="max-h-full max-w-full rounded object-contain shadow-md"
        />
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <View className="h-full w-full">
        <PerspectiveCamera makeDefault position={[0, 0.35, 4.15]} fov={36} />
        <StudioLights variant="object" />
        <PedestalScene
          frame={frame}
          selected={selected}
          hovered={hovered}
          standColorHex={BRICK_PALETTE[standColor]}
          reducedMotion={reducedMotion}
        />
      </View>
    </div>
  );
};
