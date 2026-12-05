import React from 'react';
import { Composition, type CalculateMetadataFunction } from 'remotion';
import type { ExplainerProps, VideoManifest, WorldComponent } from './types';
import { ExplainerVideo } from './ExplainerVideo';

const FPS = 30;
const FALLBACK_DURATION_FRAMES = 900;

const calculateMetadata: CalculateMetadataFunction<ExplainerProps> = ({
  props,
}) => {
  const durationMs = props.captions?.durationMs;
  const durationInFrames =
    typeof durationMs === 'number' && durationMs > 0
      ? Math.max(FPS, Math.ceil((durationMs / 1000) * FPS))
      : FALLBACK_DURATION_FRAMES;

  return {
    durationInFrames,
    fps: FPS,
  };
};

export interface CreateRootOptions {
  World: WorldComponent;
  defaultManifest: VideoManifest;
}

export function createRemotionRoot({
  World,
  defaultManifest,
}: CreateRootOptions): React.FC {
  const BoundExplainer: React.FC<ExplainerProps> = (props) => (
    <ExplainerVideo {...props} World={World} />
  );

  const defaultProps: ExplainerProps = {
    manifest: defaultManifest,
  };

  const RemotionRoot: React.FC = () => (
    <>
      <Composition
        id="Explainer16x9"
        component={BoundExplainer}
        durationInFrames={FALLBACK_DURATION_FRAMES}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={defaultProps}
        calculateMetadata={calculateMetadata}
      />
      <Composition
        id="Explainer9x16"
        component={BoundExplainer}
        durationInFrames={FALLBACK_DURATION_FRAMES}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={defaultProps}
        calculateMetadata={calculateMetadata}
      />
      <Composition
        id="Explainer1x1"
        component={BoundExplainer}
        durationInFrames={FALLBACK_DURATION_FRAMES}
        fps={FPS}
        width={1080}
        height={1080}
        defaultProps={defaultProps}
        calculateMetadata={calculateMetadata}
      />
    </>
  );

  return RemotionRoot;
}
