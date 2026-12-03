import React, { useMemo } from 'react';
import { PerspectiveCamera, RoundedBox, View } from '@react-three/drei';
import { BRICK_PALETTE, getPlasticMaterial, getSharedStudGeometry } from './materials';
import { StudioLights } from './StudioLights';
import { useWebGLSupport } from './webglSupport';

interface CameraMachineHeaderProps {
  isLive: boolean;
  isCapturing: boolean;
  filledCount: number;
  totalSlots: number;
}

const CameraCrownMesh: React.FC<CameraMachineHeaderProps> = ({
  isLive,
  isCapturing,
  filledCount,
  totalSlots,
}) => {
  const studGeo = useMemo(() => getSharedStudGeometry(), []);
  const mats = useMemo(
    () => ({
      blue: getPlasticMaterial(BRICK_PALETTE.blue, { roughness: 0.25, clearcoat: 0.42 }),
      red: getPlasticMaterial(BRICK_PALETTE.red, { roughness: 0.24, clearcoat: 0.45 }),
      green: getPlasticMaterial(BRICK_PALETTE.green, { roughness: 0.24, clearcoat: 0.45 }),
      yellow: getPlasticMaterial(BRICK_PALETTE.yellow, { roughness: 0.25, clearcoat: 0.42 }),
      charcoal: getPlasticMaterial(BRICK_PALETTE.charcoal, { roughness: 0.3, clearcoat: 0.3 }),
      cream: getPlasticMaterial(BRICK_PALETTE.cream, { roughness: 0.28, clearcoat: 0.25 }),
    }),
    [],
  );

  const statusMat = isCapturing ? mats.red : isLive ? mats.green : mats.yellow;
  const slots = Math.max(1, Math.min(8, totalSlots));

  return (
    <group position={[0, -0.1, 0]}>
      {/* Main top camera casing beam */}
      <RoundedBox
        args={[9.2, 0.85, 1.35]}
        radius={0.1}
        smoothness={3}
        castShadow
        receiveShadow
        material={mats.blue}
      />
      {/* Top studs across the camera crown */}
      {[-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => (
        <mesh
          key={`crown-${x}`}
          position={[x, 0.51, 0]}
          geometry={studGeo}
          material={mats.blue}
          castShadow
        />
      ))}

      {/* Center lens bezel housing */}
      <group position={[0, 0.05, 0.65]}>
        <RoundedBox args={[1.6, 0.9, 0.45]} radius={0.08} smoothness={3} castShadow material={mats.charcoal} />
        <mesh position={[0, 0, 0.25]} rotation={[Math.PI / 2, 0, 0]} material={mats.yellow}>
          <cylinderGeometry args={[0.32, 0.34, 0.14, 24]} />
        </mesh>
        <mesh position={[0, 0, 0.33]} rotation={[Math.PI / 2, 0, 0]} material={mats.charcoal}>
          <cylinderGeometry args={[0.21, 0.22, 0.08, 24]} />
        </mesh>
      </group>

      {/* Live / recording status brick indicator on left */}
      <group position={[-3.3, 0.02, 0.65]}>
        <RoundedBox args={[0.75, 0.46, 0.24]} radius={0.05} smoothness={2} material={mats.charcoal} />
        <mesh
          position={[0, 0, 0.16]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[0.55, 0.7, 0.55]}
          geometry={studGeo}
          material={statusMat}
        />
      </group>

      {/* Physical 3D Brick Progress Indicator per slot on right */}
      <group position={[2.7, 0.02, 0.68]}>
        {Array.from({ length: slots }).map((_, idx) => {
          const offset = (idx - (slots - 1) / 2) * 0.52;
          const isFilled = idx < filledCount;
          return (
            <RoundedBox
              key={idx}
              args={[0.4, 0.4, 0.22]}
              radius={0.04}
              smoothness={2}
              position={[offset, 0, 0]}
              material={isFilled ? mats.green : mats.cream}
            />
          );
        })}
      </group>
    </group>
  );
};

/**
 * 3D brick-built photobox camera casing header that mounts directly above
 * the live webcam screen with physical lens bezel, status light, and slot progress bricks.
 */
export const CameraMachineHeader3D: React.FC<CameraMachineHeaderProps> = (props) => {
  const webglAvailable = useWebGLSupport();

  if (!webglAvailable) {
    return (
      <div className="flex items-center justify-between rounded-t-2xl border-x-[3px] border-t-[3px] border-[#222222] bg-[#087BB8] px-4 py-2.5 text-white">
        <span className="font-display text-sm font-bold uppercase tracking-wider">
          blockphoto booth
        </span>
        <div className="flex items-center gap-1.5">
          {Array.from({ length: props.totalSlots }).map((_, idx) => (
            <span
              key={idx}
              className={`h-3.5 w-3.5 rounded-sm border border-[#222222] ${idx < props.filledCount ? 'bg-[#29994C]' : 'bg-[#FFF9E8]'
                }`}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-14 w-full overflow-hidden rounded-t-2xl border-x-[3px] border-t-[3px] border-[#054E78] bg-transparent sm:h-16">
      <View className="h-full w-full">
        <PerspectiveCamera makeDefault position={[0, 1.35, 6.2]} fov={26} />
        <StudioLights variant="object" />
        <CameraCrownMesh {...props} />
      </View>
    </div>
  );
};
