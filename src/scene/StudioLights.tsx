import React from 'react';

interface StudioLightsProps {
  variant?: 'baseplate' | 'object';
}

/**
 * Single consistent top-left studio lighting direction for true 90° overhead
 * rendering: illuminates top-left rims of studs/bricks and casts short, crisp
 * shadows cleanly toward the bottom-right (+X, +Z).
 */
export const StudioLights: React.FC<StudioLightsProps> = ({ variant = 'object' }) => {
  const isBaseplate = variant === 'baseplate';

  return (
    <>
      <ambientLight intensity={isBaseplate ? 0.68 : 0.6} color="#FFFDF8" />
      <hemisphereLight
        args={['#FFFFFF', '#C8D0D8', isBaseplate ? 0.35 : 0.42]}
        position={[0, 14, 0]}
      />
      {/* Consistent top-left key light -> short bottom-right shadows */}
      <directionalLight
        position={isBaseplate ? [-5.5, 16, -5.5] : [-5, 10, 6]}
        intensity={isBaseplate ? 1.45 : 1.55}
        color="#FFFBF2"
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={1}
        shadow-camera-far={38}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-bias={-0.0004}
        shadow-radius={2}
      />
      {/* Gentle bottom-right fill so contact shadows stay crisp, never harsh black */}
      <directionalLight position={[8, 6, 8]} intensity={0.32} color="#E6F2FF" />
    </>
  );
};
