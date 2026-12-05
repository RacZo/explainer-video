import React from 'react';
import { CameraRig } from './CameraRig';
import { KineticLabel } from './KineticLabel';
import type { VideoManifest, WorldComponent } from './types';
import { WorldCanvas } from './WorldCanvas';

export const DefaultWorld: WorldComponent = ({
  currentMs,
  frame,
  fps,
  width,
  height,
  theme,
}) => (
  <WorldCanvas
    width={width}
    height={height}
    skyTop={theme.bg}
    skyBottom={theme.bgSecondary}
    theme={theme}
    overlay={
      <KineticLabel
        text="Explainer Video Motion World"
        currentMs={currentMs}
        startMs={0}
        endMs={30000}
        top="14%"
        left="8%"
        right="8%"
        fontSize={64}
        accentWord="Motion"
        accentColor={theme.sun}
      />
    }
  >
    <CameraRig
      keyframes={[
        { ms: 0, position: [0, 1.5, 8], lookAt: [0, 0, 0] },
        { ms: 30000, position: [2.5, 0.5, 6.5], lookAt: [0, 0, 0] },
      ]}
      currentMs={currentMs}
      frame={frame}
      fps={fps}
    />
    <mesh rotation={[0.4, (frame / fps) * 0.6, 0]}>
      <icosahedronGeometry args={[1.6, 1]} />
      <meshStandardMaterial color={theme.accent} emissive={theme.accent} emissiveIntensity={0.35} />
    </mesh>
  </WorldCanvas>
);

export const defaultManifest: VideoManifest = {
  title: 'Explainer Video Starter',
  topic: 'Motion Graphics World',
  style: 'kurzgesagt-3d',
  theme: 'kurzgesagt-cosmos',
  voice: 'af_heart',
  speed: 1.05,
  format: '16:9',
  scenes: [
    {
      id: 'intro',
      narration: 'Create continuous motion-graphics worlds in videos/<slug>/.',
    },
  ],
};
