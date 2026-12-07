import React, { useEffect, useMemo } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrthographicCamera, View } from '@react-three/drei';
import * as THREE from 'three';
import { Baseplate, type BaseplateTheme } from './Baseplate';
import { StudioLights } from './StudioLights';
import {
  BRICK_METRICS,
  BRICK_PALETTE,
  disposeSharedSceneResources,
  getPlasticMaterial,
  getSharedStudGeometry,
} from './materials';
import { useWebGLState } from './webglSupport';

interface SceneRootProps {
  theme: BaseplateTheme;
  eventSource: HTMLElement | null;
}

interface StackedBrickSpec {
  /** Center X on integer/half-integer stud grid */
  x: number;
  /** Center Z on integer/half-integer stud grid */
  z: number;
  studsX: number;
  studsZ: number;
  /** Stack level: 0 = snapped directly on baseplate, 1 = stacked on layer 0, 2 = layer 1 */
  layer: 0 | 1 | 2;
  color: string;
}

const BRICK_H = BRICK_METRICS.brickHeight;

/**
 * Sharp 90-degree overhead LEGO brick snapped cleanly to the baseplate stud grid.
 * Uses exact boxGeometry (zero rounded silhouette from overhead) + cylindrical studs,
 * occluding all studs beneath it and casting short contact shadows to bottom-right.
 */
const SharpBoardBrick: React.FC<StackedBrickSpec> = ({
  x,
  z,
  studsX,
  studsZ,
  layer,
  color,
}) => {
  const mat = useMemo(
    () => getPlasticMaterial(color, { roughness: 0.42, clearcoat: 0.14 }),
    [color],
  );
  const studGeo = useMemo(() => getSharedStudGeometry(), []);

  // Small 0.03 seam gap between adjacent bricks
  const w = studsX * BRICK_METRICS.studPitch - 0.03;
  const d = studsZ * BRICK_METRICS.studPitch - 0.03;
  const baseY = layer * BRICK_H + BRICK_H * 0.5;

  const studs = useMemo(() => {
    const pts: [number, number, number][] = [];
    const hx = (studsX - 1) * 0.5;
    const hz = (studsZ - 1) * 0.5;
    for (let sz = 0; sz < studsZ; sz++) {
      for (let sx = 0; sx < studsX; sx++) {
        pts.push([sx - hx, BRICK_H * 0.5 + BRICK_METRICS.studHeight * 0.5, sz - hz]);
      }
    }
    return pts;
  }, [studsX, studsZ]);

  return (
    <group position={[x, baseY, z]}>
      <mesh castShadow receiveShadow material={mat}>
        <boxGeometry args={[w, BRICK_H, d]} />
      </mesh>
      {studs.map((p, idx) => (
        <mesh key={idx} position={p} geometry={studGeo} material={mat} castShadow receiveShadow />
      ))}
    </group>
  );
};

/**
 * Exact corner brick compositions matching assets/references/top-view-layout.png:
 * - Top-right corner: multi-layer stack of Orange, Blue, Red, Green, Yellow bricks
 * - Bottom-left corner: multi-layer stack of Yellow, Red, Orange, Blue, Green bricks
 * Aligned strictly to the 1.0-unit stud grid.
 */
const STACKED_CORNER_BRICKS: StackedBrickSpec[] = [
  // === TOP-RIGHT CORNER STACK (matching reference) ===
  // Layer 0 (snapped on baseplate)
  { x: 10.5, z: -5.5, studsX: 4, studsZ: 2, layer: 0, color: BRICK_PALETTE.yellow },
  { x: 9.0, z: -4.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.green },
  { x: 10.0, z: -4.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.orange },
  { x: 11.0, z: -4.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.red },
  { x: 10.5, z: -3.0, studsX: 2, studsZ: 1, layer: 0, color: BRICK_PALETTE.yellow },
  { x: 11.0, z: -2.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.orange },
  { x: 12.5, z: -3.5, studsX: 2, studsZ: 2, layer: 0, color: BRICK_PALETTE.blue },
  { x: 12.5, z: -1.5, studsX: 2, studsZ: 2, layer: 0, color: BRICK_PALETTE.red },
  { x: 13.0, z: 0.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.yellow },
  // Layer 1 (stacked on top of Layer 0)
  { x: 7.5, z: -6.5, studsX: 2, studsZ: 2, layer: 1, color: BRICK_PALETTE.orange },
  { x: 10.0, z: -6.0, studsX: 4, studsZ: 2, layer: 1, color: BRICK_PALETTE.red },
  { x: 12.0, z: -5.5, studsX: 1, studsZ: 3, layer: 1, color: BRICK_PALETTE.green },
  // Layer 2 (topmost right edge cap)
  { x: 13.0, z: -5.5, studsX: 1, studsZ: 3, layer: 2, color: BRICK_PALETTE.yellow },

  // === BOTTOM-LEFT CORNER STACK (matching reference) ===
  // Layer 0 (snapped on baseplate)
  { x: -13.0, z: 0.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.yellow },
  { x: -12.5, z: 1.5, studsX: 2, studsZ: 2, layer: 0, color: BRICK_PALETTE.red },
  { x: -11.0, z: 2.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.orange },
  { x: -11.0, z: 3.0, studsX: 1, studsZ: 1, layer: 0, color: BRICK_PALETTE.yellow },
  { x: -12.5, z: 3.5, studsX: 2, studsZ: 2, layer: 0, color: BRICK_PALETTE.blue },
  { x: -13.0, z: 6.0, studsX: 1, studsZ: 3, layer: 0, color: BRICK_PALETTE.yellow },
  { x: -12.0, z: 6.0, studsX: 1, studsZ: 3, layer: 0, color: BRICK_PALETTE.green },
  { x: -11.0, z: 5.5, studsX: 1, studsZ: 4, layer: 0, color: BRICK_PALETTE.red },
  { x: -9.0, z: 7.0, studsX: 3, studsZ: 1, layer: 0, color: BRICK_PALETTE.blue },
  { x: -6.5, z: 7.0, studsX: 2, studsZ: 1, layer: 0, color: BRICK_PALETTE.orange },
  // Layer 1 (stacked on top of Layer 0)
  { x: -12.5, z: 1.5, studsX: 2, studsZ: 2, layer: 1, color: BRICK_PALETTE.red },
  { x: -11.0, z: 5.5, studsX: 1, studsZ: 4, layer: 1, color: BRICK_PALETTE.red },
];

/**
 * Triggers an on-demand WebGL frame only when theme or viewport changes,
 * eliminating continuous 60 FPS GPU/CPU background rendering behind /booth recording.
 */
const DemandSceneInvalidator: React.FC<{ theme: BaseplateTheme }> = ({ theme }) => {
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);

  useEffect(() => {
    invalidate();
  }, [invalidate, theme, size.width, size.height]);

  return null;
};

/**
 * Single persistent WebGL Canvas locked at TRUE 90° overhead Orthographic perspective.
 * Zero tilt, zero orbit, zero isometric distortion — pure tabletop LEGO baseplate.
 * Uses `frameloop="demand"` so the static 3D baseplate uses 0% GPU/CPU during camera recording.
 */
export const SceneRoot: React.FC<SceneRootProps> = ({ theme, eventSource }) => {
  const { available, setContextLost } = useWebGLState();

  const dpr = useMemo<[number, number]>(() => {
    if (typeof window === 'undefined') return [1, 1.5];
    const isMobile = window.innerWidth < 768;
    return isMobile ? [1, 1.5] : [1, 2];
  }, []);

  useEffect(() => {
    return () => {
      disposeSharedSceneResources();
    };
  }, []);

  const bgHex =
    theme === 'yellow'
      ? BRICK_PALETTE.baseYellow
      : theme === 'cream'
        ? '#EDE6D4'
        : BRICK_PALETTE.baseBlue;

  if (!available) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{ backgroundColor: bgHex }}
      />
    );
  }

  return (
    <>
      <View className="pointer-events-none fixed inset-0 z-0">
        <color attach="background" args={[bgHex]} />
        {/* Locked 90-degree straight-down OrthographicCamera (zero tilt!) */}
        <OrthographicCamera
          makeDefault
          position={[0, 20, 0.0001]}
          zoom={54}
          near={0.1}
          far={60}
          onUpdate={(cam) => {
            cam.up.set(0, 0, -1);
            cam.lookAt(0, 0, 0);
          }}
        />
        <StudioLights variant="baseplate" />
        <Baseplate theme={theme} cols={36} rows={24} position={[0, 0, 0]} />

        {/* Multi-layer sharp 90° corner brick stacks */}
        {STACKED_CORNER_BRICKS.map((brick, idx) => (
          <SharpBoardBrick key={idx} {...brick} />
        ))}
      </View>

      <div className="pointer-events-none fixed inset-0 z-0">
        <Canvas
          frameloop="demand"
          shadows="percentage"
          dpr={dpr}
          eventSource={eventSource ?? undefined}
          eventPrefix="client"
          gl={{
            antialias: true,
            alpha: true,
            powerPreference: 'default',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.02,
          }}
          onCreated={({ gl, invalidate }) => {
            const canvas = gl.domElement;
            const handleLost = (e: Event) => {
              e.preventDefault();
              setContextLost(true);
            };
            const handleRestored = () => {
              setContextLost(false);
              invalidate();
            };
            canvas.addEventListener('webglcontextlost', handleLost, false);
            canvas.addEventListener('webglcontextrestored', handleRestored, false);
            invalidate();
          }}
        >
          <DemandSceneInvalidator theme={theme} />
          <View.Port />
        </Canvas>
      </div>
    </>
  );
};
