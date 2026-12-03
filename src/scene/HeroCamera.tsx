import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { ContactShadows, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { BRICK_PALETTE, getPlasticMaterial, getSharedStudGeometry } from './materials';
import { useSessionStore } from '../state/session';

/**
 * Detailed brick-built 3D Hero Photobooth Camera for the Homepage.
 * Features a multi-brick body, concentric stepped camera lens with glass optic,
 * red brick shutter button, flash unit, viewfinder, decorative loose bricks,
 * and an emerging classic photostrip.
 */
export const HeroCamera: React.FC = () => {
  const rootRef = useRef<THREE.Group>(null);
  const stripRef = useRef<THREE.Group>(null);
  const floatBrickARef = useRef<THREE.Group>(null);
  const floatBrickBRef = useRef<THREE.Group>(null);
  const reducedMotion = useSessionStore((s) => s.reducedMotion);

  const mats = useMemo(
    () => ({
      red: getPlasticMaterial(BRICK_PALETTE.red, { roughness: 0.24, clearcoat: 0.45 }),
      blue: getPlasticMaterial(BRICK_PALETTE.blue, { roughness: 0.25, clearcoat: 0.42 }),
      yellow: getPlasticMaterial(BRICK_PALETTE.yellow, { roughness: 0.26, clearcoat: 0.4 }),
      green: getPlasticMaterial(BRICK_PALETTE.green, { roughness: 0.26, clearcoat: 0.4 }),
      cream: getPlasticMaterial(BRICK_PALETTE.cream, { roughness: 0.3, clearcoat: 0.25 }),
      charcoal: getPlasticMaterial(BRICK_PALETTE.charcoal, { roughness: 0.32, clearcoat: 0.3 }),
      lightGray: getPlasticMaterial(BRICK_PALETTE.lightGray, { roughness: 0.28, clearcoat: 0.35 }),
      lensGlass: new THREE.MeshPhysicalMaterial({
        color: '#0B1A30',
        roughness: 0.05,
        metalness: 0.15,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        reflectivity: 1.0,
      }),
      flashGlass: new THREE.MeshPhysicalMaterial({
        color: '#FFFDF5',
        emissive: '#FFE8A3',
        emissiveIntensity: 0.25,
        roughness: 0.12,
        clearcoat: 0.8,
      }),
    }),
    [],
  );

  const studGeo = useMemo(() => getSharedStudGeometry(), []);

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.getElapsedTime();

    if (rootRef.current) {
      rootRef.current.rotation.y = -0.32 + Math.sin(t * 0.65) * 0.12;
      rootRef.current.rotation.x = 0.06 + Math.cos(t * 0.5) * 0.03;
      rootRef.current.position.y = Math.sin(t * 1.1) * 0.08;
    }
    if (stripRef.current) {
      stripRef.current.position.y = -1.32 - Math.sin(t * 1.3) * 0.06;
    }
    if (floatBrickARef.current) {
      floatBrickARef.current.position.y = 1.45 + Math.sin(t * 1.4 + 0.5) * 0.14;
      floatBrickARef.current.rotation.y = t * 0.35;
    }
    if (floatBrickBRef.current) {
      floatBrickBRef.current.position.y = -1.05 + Math.cos(t * 1.2 + 1.1) * 0.12;
      floatBrickBRef.current.rotation.y = -t * 0.3;
    }
  });

  return (
    <group>
      <group ref={rootRef} rotation={[0.06, -0.32, 0]} position={[0, 0.15, 0]}>
        {/* Main cream/white lower camera body built from layered bricks */}
        <RoundedBox
          args={[3.4, 2.05, 1.65]}
          radius={0.12}
          smoothness={4}
          position={[0, 0, 0]}
          castShadow
          receiveShadow
          material={mats.cream}
        />

        {/* Classic Brick Blue top cap strip */}
        <RoundedBox
          args={[3.44, 0.52, 1.69]}
          radius={0.1}
          smoothness={4}
          position={[0, 0.88, 0]}
          castShadow
          receiveShadow
          material={mats.blue}
        />

        {/* Subtle red center accent band */}
        <RoundedBox
          args={[3.46, 0.22, 1.68]}
          radius={0.04}
          smoothness={3}
          position={[0, 0.42, 0]}
          castShadow
          material={mats.red}
        />

        {/* Top row of physical studs along the blue camera crown */}
        {[-1.2, -0.6, 0, 0.6, 1.2].map((x) =>
          [-0.4, 0.4].map((z) => (
            <mesh
              key={`top-${x}-${z}`}
              position={[x, 1.22, z]}
              geometry={studGeo}
              material={mats.blue}
              castShadow
              receiveShadow
            />
          )),
        )}

        {/* Prominent Red Brick Shutter Button on top-right */}
        <group position={[1.1, 1.32, 0.15]}>
          <RoundedBox
            args={[0.62, 0.28, 0.62]}
            radius={0.06}
            smoothness={3}
            castShadow
            material={mats.red}
          />
          <mesh position={[0, 0.22, 0]} geometry={studGeo} material={mats.red} castShadow />
        </group>

        {/* Viewfinder brick housing on top-left */}
        <group position={[-0.95, 1.38, 0]}>
          <RoundedBox
            args={[0.92, 0.52, 1.1]}
            radius={0.08}
            smoothness={3}
            castShadow
            material={mats.charcoal}
          />
          <RoundedBox
            args={[0.56, 0.28, 0.1]}
            radius={0.03}
            smoothness={2}
            position={[0, 0, 0.54]}
            material={mats.lensGlass}
          />
        </group>

        {/* Flash brick module on upper-right front */}
        <group position={[1.08, 0.88, 0.86]}>
          <RoundedBox
            args={[0.72, 0.34, 0.18]}
            radius={0.05}
            smoothness={3}
            castShadow
            material={mats.charcoal}
          />
          <RoundedBox
            args={[0.56, 0.22, 0.08]}
            radius={0.03}
            smoothness={2}
            position={[0, 0, 0.08]}
            material={mats.flashGlass}
          />
        </group>

        {/* Green status indicator stud on upper-left front */}
        <mesh
          position={[-1.2, 0.88, 0.88]}
          rotation={[Math.PI / 2, 0, 0]}
          geometry={studGeo}
          material={mats.green}
          castShadow
        />

        {/* Multi-tiered 3D Camera Lens Assembly */}
        <group position={[0, -0.08, 0.85]}>
          {/* Outer charcoal barrel */}
          <mesh rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow material={mats.charcoal}>
            <cylinderGeometry args={[0.88, 0.92, 0.44, 32]} />
          </mesh>
          {/* Yellow accent ring */}
          <mesh position={[0, 0, 0.22]} rotation={[Math.PI / 2, 0, 0]} castShadow material={mats.yellow}>
            <cylinderGeometry args={[0.76, 0.8, 0.16, 32]} />
          </mesh>
          {/* Inner dark optic barrel */}
          <mesh position={[0, 0, 0.32]} rotation={[Math.PI / 2, 0, 0]} castShadow material={mats.charcoal}>
            <cylinderGeometry args={[0.64, 0.68, 0.22, 32]} />
          </mesh>
          {/* Glossy curved glass lens */}
          <mesh position={[0, 0, 0.39]} material={mats.lensGlass}>
            <sphereGeometry args={[0.54, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.35]} />
          </mesh>
        </group>

        {/* Printer slot lip underneath camera */}
        <RoundedBox
          args={[1.45, 0.22, 0.32]}
          radius={0.04}
          smoothness={2}
          position={[0, -1.04, 0.45]}
          castShadow
          material={mats.charcoal}
        />

        {/* Emerging Classic Photostrip */}
        <group ref={stripRef} position={[0, -1.32, 0.46]} rotation={[0.12, 0, 0]}>
          <RoundedBox
            args={[1.05, 1.18, 0.04]}
            radius={0.01}
            smoothness={2}
            castShadow
            material={mats.cream}
          />
          {/* Stylized mini photo frames on the emerging strip */}
          {[0.32, -0.02, -0.36].map((y, idx) => (
            <mesh key={idx} position={[0, y, 0.024]}>
              <planeGeometry args={[0.82, 0.26]} />
              <meshStandardMaterial
                color={idx === 0 ? '#087BB8' : idx === 1 ? '#E63832' : '#29994C'}
                roughness={0.4}
              />
            </mesh>
          ))}
        </group>
      </group>

      {/* Tasteful floating decorative 2x2 and 2x1 bricks */}
      <group ref={floatBrickARef} position={[-2.25, 1.45, -0.4]} rotation={[0.25, 0.4, 0.18]}>
        <RoundedBox args={[0.86, 0.56, 0.86]} radius={0.07} smoothness={3} castShadow material={mats.red} />
        {[-0.22, 0.22].map((x) =>
          [-0.22, 0.22].map((z) => (
            <mesh
              key={`fa-${x}-${z}`}
              position={[x, 0.36, z]}
              scale={[0.68, 0.8, 0.68]}
              geometry={studGeo}
              material={mats.red}
              castShadow
            />
          )),
        )}
      </group>

      <group ref={floatBrickBRef} position={[2.2, -1.05, 0.2]} rotation={[-0.2, -0.5, -0.15]}>
        <RoundedBox args={[1.15, 0.46, 0.62]} radius={0.07} smoothness={3} castShadow material={mats.green} />
        {[-0.28, 0.28].map((x) => (
          <mesh
            key={`fb-${x}`}
            position={[x, 0.31, 0]}
            scale={[0.68, 0.8, 0.68]}
            geometry={studGeo}
            material={mats.green}
            castShadow
          />
        ))}
      </group>

      <ContactShadows position={[0, -2.15, 0]} opacity={0.42} scale={8.5} blur={2.2} far={4} />
    </group>
  );
};
