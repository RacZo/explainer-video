import React from 'react';
import '@react-three/fiber';
import { ThreeCanvas } from '@remotion/three';
import { AbsoluteFill } from 'remotion';
import type { ThemePalette } from './themes';

interface WorldCanvasProps {
  width: number;
  height: number;
  skyTop: string;
  skyBottom: string;
  theme: ThemePalette;
  fogColor?: string;
  fogNear?: number;
  fogFar?: number;
  overlay?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Full-bleed continuous 3D world canvas with dynamic morphing sky gradient
 * and stylized Kurzgesagt-inspired studio lighting.
 */
export const WorldCanvas: React.FC<WorldCanvasProps> = ({
  width,
  height,
  skyTop,
  skyBottom,
  theme,
  fogColor,
  fogNear = 24,
  fogFar = 68,
  overlay,
  children,
}) => {
  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(180deg, ${skyTop} 0%, ${skyBottom} 100%)`,
        overflow: 'hidden',
      }}
    >
      {/* Subtle atmospheric glow */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 72% 24%, ${theme.sun}22 0%, transparent 52%)`,
          pointerEvents: 'none',
        }}
      />

      <ThreeCanvas
        width={width}
        height={height}
        gl={{ antialias: true, alpha: true }}
        camera={{ fov: 45, near: 0.1, far: 250 }}
        style={{ width, height, backgroundColor: 'transparent' }}
      >
        {fogColor ? <fog attach="fog" args={[fogColor, fogNear, fogFar]} /> : null}
        <ambientLight intensity={0.62} />
        <hemisphereLight args={[skyBottom, '#090D2E', 0.85]} />
        <directionalLight position={[14, 18, 12]} intensity={1.75} color="#FFF8E7" />
        <directionalLight position={[-12, 6, -10]} intensity={0.7} color={theme.accent} />
        {children}
      </ThreeCanvas>

      {overlay}
    </AbsoluteFill>
  );
};
