import React from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { sampleCameraTrack } from './choreography';
import type { CameraKeyframe } from './types';

interface CameraRigProps {
  keyframes: CameraKeyframe[];
  currentMs: number;
  frame: number;
  fps: number;
  driftAmplitude?: number;
}

/**
 * Deterministically drives the Three.js camera synchronously from frame/currentMs.
 * Never uses useFrame() so parallel headless Remotion renders stay exact.
 */
export const CameraRig: React.FC<CameraRigProps> = ({
  keyframes,
  currentMs,
  frame,
  fps,
  driftAmplitude = 0.16,
}) => {
  const { camera } = useThree();
  const t = frame / Math.max(1, fps);
  const sampled = sampleCameraTrack(keyframes, currentMs);

  const driftX = Math.sin(t * 0.85) * driftAmplitude;
  const driftY = Math.cos(t * 0.65) * driftAmplitude * 0.65;

  camera.position.set(
    sampled.position[0] + driftX,
    sampled.position[1] + driftY,
    sampled.position[2],
  );
  camera.lookAt(sampled.lookAt[0], sampled.lookAt[1], sampled.lookAt[2]);

  if (camera instanceof THREE.PerspectiveCamera) {
    if (Math.abs(camera.fov - sampled.fov) > 0.01) {
      camera.fov = sampled.fov;
      camera.updateProjectionMatrix();
    }
  }
  camera.updateMatrixWorld();

  return null;
};
