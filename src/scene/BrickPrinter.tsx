import React, { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows, PerspectiveCamera, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { BRICK_PALETTE, getPlasticMaterial, getSharedStudGeometry } from './materials';
import { StudioLights } from './StudioLights';
import { useSessionStore } from '../state/session';
import { useWebGLSupport } from './webglSupport';

interface BrickPrinterProps {
  imageUrl: string | null;
  aspectRatio: number; // frame.width / frame.height
  progress: number; // 0 to 1
  completed: boolean;
}

const CONFETTI_SEEDS = [
  { x: -2.2, y: 1.5, z: 0.4, color: BRICK_PALETTE.red, speed: 1.2 },
  { x: 2.1, y: 1.8, z: -0.3, color: BRICK_PALETTE.blue, speed: 1.0 },
  { x: -1.6, y: 2.2, z: -0.5, color: BRICK_PALETTE.yellow, speed: 1.4 },
  { x: 1.7, y: 1.4, z: 0.6, color: BRICK_PALETTE.green, speed: 1.1 },
  { x: -2.5, y: 0.9, z: -0.2, color: BRICK_PALETTE.blue, speed: 1.3 },
  { x: 2.4, y: 1.1, z: 0.2, color: BRICK_PALETTE.red, speed: 0.9 },
];

const PrinterScene: React.FC<BrickPrinterProps & { reducedMotion: boolean }> = ({
  imageUrl,
  aspectRatio,
  progress,
  completed,
  reducedMotion,
}) => {
  const printerRef = useRef<THREE.Group>(null);
  const paperRef = useRef<THREE.Group>(null);
  const confettiRefs = useRef<(THREE.Mesh | null)[]>([]);
  const textureRef = useRef<THREE.Texture | null>(null);
  const [texture, setTexture] = React.useState<THREE.Texture | null>(null);

  const studGeo = useMemo(() => getSharedStudGeometry(), []);
  const mats = useMemo(
    () => ({
      red: getPlasticMaterial(BRICK_PALETTE.red, { roughness: 0.24, clearcoat: 0.45 }),
      blue: getPlasticMaterial(BRICK_PALETTE.blue, { roughness: 0.26, clearcoat: 0.42 }),
      cream: getPlasticMaterial(BRICK_PALETTE.cream, { roughness: 0.28, clearcoat: 0.25 }),
      charcoal: getPlasticMaterial(BRICK_PALETTE.charcoal, { roughness: 0.32, clearcoat: 0.3 }),
      green: getPlasticMaterial(BRICK_PALETTE.green, { roughness: 0.25, clearcoat: 0.4 }),
      yellow: getPlasticMaterial(BRICK_PALETTE.yellow, { roughness: 0.26, clearcoat: 0.4 }),
    }),
    [],
  );

  // Load actual composited photo as texture with proper sRGB & disposal
  useEffect(() => {
    if (!imageUrl) {
      setTexture(null);
      return;
    }
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.load(imageUrl, (loaded) => {
      if (cancelled) {
        loaded.dispose();
        return;
      }
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.minFilter = THREE.LinearFilter;
      loaded.magFilter = THREE.LinearFilter;
      loaded.needsUpdate = true;
      if (textureRef.current) {
        textureRef.current.dispose();
      }
      textureRef.current = loaded;
      setTexture(loaded);
    });

    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  useEffect(() => {
    return () => {
      if (textureRef.current) {
        textureRef.current.dispose();
        textureRef.current = null;
      }
    };
  }, []);

  // Size paper plane accurately to the actual exported image aspect ratio
  const effectiveAspect =
    texture?.image && (texture.image as HTMLImageElement).naturalWidth > 0
      ? (texture.image as HTMLImageElement).naturalWidth /
      (texture.image as HTMLImageElement).naturalHeight
      : aspectRatio;

  const { paperW, paperH } = useMemo(() => {
    const maxW = 2.0;
    const maxH = 2.3;
    let w = maxW;
    let h = w / Math.max(0.22, effectiveAspect);
    if (h > maxH) {
      h = maxH;
      w = h * effectiveAspect;
    }
    return { paperW: w, paperH: h };
  }, [effectiveAspect]);

  useFrame((state) => {
    const t = state.clock.getElapsedTime();

    // Subtle mechanical vibration while actively printing
    if (printerRef.current) {
      if (!reducedMotion && progress > 0 && progress < 1) {
        printerRef.current.position.x = Math.sin(t * 42) * 0.015;
      } else {
        printerRef.current.position.x = 0;
      }
      printerRef.current.rotation.y = reducedMotion ? -0.18 : -0.18 + Math.sin(t * 0.6) * 0.06;
    }

    // Paper slides smoothly out of the front/bottom slot
    if (paperRef.current) {
      const startY = 0.65;
      const endY = -1.25;
      const eased = 1 - Math.pow(1 - Math.min(1, Math.max(0, progress)), 2.2);
      paperRef.current.position.y = THREE.MathUtils.lerp(startY, endY, eased);
      paperRef.current.position.z = 0.92 + eased * 0.28;
    }

    // Decorative brick confetti celebration on completion
    if (completed && !reducedMotion) {
      confettiRefs.current.forEach((mesh, idx) => {
        if (!mesh) return;
        const seed = CONFETTI_SEEDS[idx];
        mesh.position.y = seed.y + Math.sin(t * seed.speed * 2 + idx) * 0.35;
        mesh.rotation.x = t * seed.speed;
        mesh.rotation.y = t * seed.speed * 1.3;
      });
    }
  });

  return (
    <group position={[0, 0.45, 0]}>
      <group ref={printerRef} rotation={[0.08, -0.18, 0]}>
        {/* Main Printer Brick Body */}
        <RoundedBox
          args={[3.7, 1.55, 2.0]}
          radius={0.12}
          smoothness={4}
          position={[0, 0.75, 0]}
          castShadow
          receiveShadow
          material={mats.cream}
        />

        {/* Red Brick Top Lid */}
        <RoundedBox
          args={[3.76, 0.45, 2.06]}
          radius={0.09}
          smoothness={3}
          position={[0, 1.62, 0]}
          castShadow
          receiveShadow
          material={mats.red}
        />

        {/* Top studs on printer lid */}
        {[-1.35, -0.45, 0.45, 1.35].map((x) =>
          [-0.45, 0.45].map((z) => (
            <mesh
              key={`pr-stud-${x}-${z}`}
              position={[x, 1.93, z]}
              geometry={studGeo}
              material={mats.red}
              castShadow
            />
          )),
        )}

        {/* Blue front accent bar */}
        <RoundedBox
          args={[3.78, 0.24, 0.14]}
          radius={0.04}
          smoothness={2}
          position={[0, 1.24, 0.98]}
          material={mats.blue}
        />

        {/* Status LED brick on front-right */}
        <mesh
          position={[1.38, 1.24, 1.09]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[0.55, 0.7, 0.55]}
          geometry={studGeo}
          material={completed ? mats.green : mats.yellow}
        />

        {/* Physical Paper Output Slot & Rollers */}
        <RoundedBox
          args={[2.45, 0.34, 0.4]}
          radius={0.06}
          smoothness={2}
          position={[0, 0.18, 0.94]}
          castShadow
          material={mats.charcoal}
        />

        {/* Emerging Photostrip textured with the user's ACTUAL composited PNG */}
        <group ref={paperRef} position={[0, 0.65, 0.92]} rotation={[0.14, 0, 0]}>
          <RoundedBox
            args={[paperW + 0.08, paperH + 0.08, 0.035]}
            radius={0.01}
            smoothness={2}
            castShadow
            material={mats.cream}
          />
          <mesh position={[0, 0, 0.022]}>
            <planeGeometry args={[paperW, paperH]} />
            {texture ? (
              <meshBasicMaterial map={texture} toneMapped={false} />
            ) : (
              <meshStandardMaterial color="#EAEAEA" />
            )}
          </mesh>
        </group>
      </group>

      {/* Celebration decorative 3D bricks */}
      {completed &&
        CONFETTI_SEEDS.map((seed, idx) => (
          <mesh
            key={idx}
            ref={(el) => {
              confettiRefs.current[idx] = el;
            }}
            position={[seed.x, seed.y, seed.z]}
            castShadow
            material={getPlasticMaterial(seed.color)}
          >
            <boxGeometry args={[0.36, 0.22, 0.36]} />
          </mesh>
        ))}

      <ContactShadows position={[0, -2.55, 0]} opacity={0.38} scale={9} blur={2.4} far={5} />
    </group>
  );
};

export const BrickPrinter3D: React.FC<BrickPrinterProps> = (props) => {
  const reducedMotion = useSessionStore((s) => s.reducedMotion);
  const webglAvailable = useWebGLSupport();

  if (!webglAvailable) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border-[3px] border-[#222222] bg-[#FFF9E8] p-6">
        <div className="rounded-xl border-2 border-[#222222] bg-[#E63832] px-4 py-2 font-display text-sm font-bold text-white">
          Printing Photostrip ({Math.round(props.progress * 100)}%)
        </div>
        {props.imageUrl && (
          <img
            src={props.imageUrl}
            alt="Printed photo preview"
            className="max-h-72 rounded border-2 border-[#222222] object-contain shadow-md"
          />
        )}
      </div>
    );
  }

  return (
    <div className="relative h-[400px] w-full overflow-hidden rounded-3xl sm:h-[470px]">
      <Canvas
        shadows="percentage"
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true }}
        className="h-full w-full"
      >
        <PerspectiveCamera makeDefault position={[0, 0.35, 6.2]} fov={38} />
        <StudioLights variant="object" />
        <PrinterScene {...props} reducedMotion={reducedMotion} />
      </Canvas>
    </div>
  );
};
