import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { ContactShadows, PerspectiveCamera, RoundedBox, View } from '@react-three/drei';
import * as THREE from 'three';
import { BRICK_PALETTE, getPlasticMaterial, getSharedStudGeometry } from './materials';
import { StudioLights } from './StudioLights';
import { useSessionStore } from '../state/session';
import { useWebGLSupport } from './webglSupport';

export type HowItWorksStepKind = 'pick' | 'pose' | 'keep';

const StepMesh: React.FC<{ kind: HowItWorksStepKind; reducedMotion: boolean }> = ({
  kind,
  reducedMotion,
}) => {
  const ref = useRef<THREE.Group>(null);
  const studGeo = useMemo(() => getSharedStudGeometry(), []);

  const mats = useMemo(
    () => ({
      red: getPlasticMaterial(BRICK_PALETTE.red),
      blue: getPlasticMaterial(BRICK_PALETTE.blue),
      yellow: getPlasticMaterial(BRICK_PALETTE.yellow),
      green: getPlasticMaterial(BRICK_PALETTE.green),
      cream: getPlasticMaterial(BRICK_PALETTE.cream),
      charcoal: getPlasticMaterial(BRICK_PALETTE.charcoal),
    }),
    [],
  );

  useFrame((state) => {
    if (reducedMotion || !ref.current) return;
    const t = state.clock.getElapsedTime();
    ref.current.rotation.y = Math.sin(t * 0.9 + (kind === 'pick' ? 0 : kind === 'pose' ? 1.5 : 3)) * 0.25;
    ref.current.position.y = Math.sin(t * 1.4) * 0.06;
  });

  return (
    <group ref={ref}>
      {kind === 'pick' && (
        <group>
          {/* Blue brick pedestal */}
          <RoundedBox args={[1.6, 0.4, 1.0]} radius={0.06} smoothness={3} position={[0, -0.7, 0]} castShadow material={mats.blue} />
          {[-0.5, 0, 0.5].map((x) => (
            <mesh key={x} position={[x, -0.44, 0.25]} scale={[0.65, 0.8, 0.65]} geometry={studGeo} material={mats.blue} castShadow />
          ))}
          {/* Mini cream frame standing upright */}
          <RoundedBox args={[0.92, 1.45, 0.12]} radius={0.04} smoothness={2} position={[0, 0.18, -0.05]} castShadow material={mats.cream} />
          {[0.45, 0.05, -0.35].map((y, i) => (
            <RoundedBox
              key={i}
              args={[0.68, 0.28, 0.05]}
              radius={0.02}
              smoothness={2}
              position={[0, y + 0.12, 0.04]}
              material={i === 0 ? mats.red : i === 1 ? mats.yellow : mats.green}
            />
          ))}
        </group>
      )}

      {kind === 'pose' && (
        <group>
          {/* Mini brick camera */}
          <RoundedBox args={[1.9, 1.15, 0.95]} radius={0.09} smoothness={3} castShadow material={mats.red} />
          <RoundedBox args={[1.92, 0.28, 0.97]} radius={0.06} smoothness={2} position={[0, 0.5, 0]} castShadow material={mats.cream} />
          <mesh position={[0.55, 0.72, 0]} geometry={studGeo} material={mats.yellow} castShadow />
          <mesh position={[-0.55, 0.72, 0]} geometry={studGeo} material={mats.blue} castShadow />
          {/* Lens */}
          <mesh position={[0, -0.05, 0.55]} rotation={[Math.PI / 2, 0, 0]} castShadow material={mats.charcoal}>
            <cylinderGeometry args={[0.42, 0.46, 0.34, 24]} />
          </mesh>
          <mesh position={[0, -0.05, 0.66]} rotation={[Math.PI / 2, 0, 0]} material={mats.yellow}>
            <cylinderGeometry args={[0.3, 0.32, 0.18, 24]} />
          </mesh>
        </group>
      )}

      {kind === 'keep' && (
        <group>
          {/* Mini brick printer */}
          <RoundedBox args={[1.9, 0.95, 1.1]} radius={0.08} smoothness={3} position={[0, 0.2, 0]} castShadow material={mats.green} />
          {[-0.55, 0, 0.55].map((x) => (
            <mesh key={x} position={[x, 0.74, 0]} scale={[0.75, 0.85, 0.75]} geometry={studGeo} material={mats.green} castShadow />
          ))}
          <RoundedBox args={[1.1, 0.16, 0.2]} radius={0.03} smoothness={2} position={[0, -0.25, 0.48]} material={mats.charcoal} />
          {/* Emerging photo strip */}
          <RoundedBox args={[0.82, 0.85, 0.05]} radius={0.01} smoothness={2} position={[0, -0.58, 0.52]} rotation={[0.15, 0, 0]} castShadow material={mats.cream} />
          <RoundedBox args={[0.6, 0.24, 0.03]} radius={0.01} smoothness={2} position={[0, -0.45, 0.56]} rotation={[0.15, 0, 0]} material={mats.blue} />
          <RoundedBox args={[0.6, 0.24, 0.03]} radius={0.01} smoothness={2} position={[0, -0.76, 0.6]} rotation={[0.15, 0, 0]} material={mats.red} />
        </group>
      )}
    </group>
  );
};

export const HowItWorksObject3D: React.FC<{ kind: HowItWorksStepKind; className?: string }> = ({
  kind,
  className = 'h-36 w-full',
}) => {
  const reducedMotion = useSessionStore((s) => s.reducedMotion);
  const webglAvailable = useWebGLSupport();

  if (!webglAvailable) {
    return (
      <div className={`flex items-center justify-center rounded-xl bg-[#F4C521]/25 font-display text-2xl font-bold text-[#222222] ${className}`}>
        {kind === 'pick' ? '1' : kind === 'pose' ? '2' : '3'}
      </div>
    );
  }

  return (
    <div className={className}>
      <View className="h-full w-full">
        <PerspectiveCamera makeDefault position={[0, 0.5, 3.6]} fov={36} />
        <StudioLights variant="object" />
        <StepMesh kind={kind} reducedMotion={reducedMotion} />
        <ContactShadows position={[0, -1.1, 0]} opacity={0.38} scale={4} blur={2} far={3} />
      </View>
    </div>
  );
};
