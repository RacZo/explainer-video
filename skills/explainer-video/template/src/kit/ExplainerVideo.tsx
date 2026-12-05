import React from 'react';
import {
  AbsoluteFill,
  Audio,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { getTheme } from './themes';
import type {
  BeatTiming,
  CaptionWord,
  ExplainerProps,
  WorldComponent,
} from './types';
import { WordCaptions } from './WordCaptions';

interface ExplainerVideoProps extends ExplainerProps {
  World: WorldComponent;
}

function isSpeakingAt(words: CaptionWord[], ms: number): number {
  if (words.length === 0) {
    return 0;
  }
  const padMs = 240;
  let minGap = Infinity;
  for (const w of words) {
    if (ms >= w.startMs && ms <= w.endMs) {
      return 1;
    }
    const dist = ms < w.startMs ? w.startMs - ms : ms - w.endMs;
    if (dist < minGap) {
      minGap = dist;
    }
  }
  return minGap >= padMs ? 0 : 1 - minGap / padMs;
}

function buildFallbackBeats(
  manifest: ExplainerProps['manifest'],
  totalDurationMs: number,
): BeatTiming[] {
  const count = Math.max(1, manifest.scenes.length);
  const span = totalDurationMs / count;
  return manifest.scenes.map((scene, idx) => ({
    id: scene.id,
    index: idx,
    startMs: Math.round(idx * span),
    endMs: Math.round((idx + 1) * span),
  }));
}

export const ExplainerVideo: React.FC<ExplainerVideoProps> = ({
  manifest,
  captions,
  audioFile,
  sfxFile,
  musicFile,
  World,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isVertical = height > width;
  const theme = getTheme(manifest.theme);
  const currentMs = (frame / fps) * 1000;
  const totalDurationMs = (durationInFrames / fps) * 1000;

  const beats =
    captions?.scenes && captions.scenes.length > 0
      ? captions.scenes
      : buildFallbackBeats(manifest, totalDurationMs);

  const words = captions?.words ?? [];
  const captionsEnabled = manifest.captions?.enabled !== false;

  return (
    <AbsoluteFill style={{ backgroundColor: theme.bg }}>
      {audioFile ? <Audio src={staticFile(audioFile)} volume={1} /> : null}
      {sfxFile ? <Audio src={staticFile(sfxFile)} volume={0.35} /> : null}
      {musicFile ? (
        <Audio
          src={staticFile(musicFile)}
          loop
          volume={(f) => 0.26 - isSpeakingAt(words, (f / fps) * 1000) * 0.16}
        />
      ) : null}

      <World
        manifest={manifest}
        beats={beats}
        currentMs={currentMs}
        frame={frame}
        fps={fps}
        durationInFrames={durationInFrames}
        width={width}
        height={height}
        isVertical={isVertical}
        theme={theme}
      />

      <WordCaptions words={words} theme={theme} enabled={captionsEnabled} />
    </AbsoluteFill>
  );
};

export const VideoExplainer = ExplainerVideo;
