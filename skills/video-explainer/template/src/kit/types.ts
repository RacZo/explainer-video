import type React from 'react';
import type { ThemePalette } from './themes';

export type ThemeName =
  | 'kurzgesagt-cosmos'
  | 'kurzgesagt-daylight'
  | 'kurzgesagt-sunset'
  | 'midnight-neon'
  | 'editorial-warm'
  | 'blueprint-tech'
  | 'emerald-studio';

export type VideoFormat = '9:16' | '16:9' | '1:1';

export type ExplainerStyle =
  | 'kurzgesagt-3d'
  | '2.5d-parallax'
  | 'isometric'
  | 'motion-graphics'
  | '2d-storytelling'
  | 'whiteboard'
  | 'kinetic-typography'
  | 'comic-book'
  | 'claymation-stopmotion'
  | 'mixed-media-collage';

export interface SceneManifestItem {
  id: string;
  narration: string;
  sfx?: 'whoosh' | 'pop' | 'none';
  [key: string]: unknown;
}

export interface VideoManifest {
  title: string;
  topic: string;
  style?: ExplainerStyle;
  theme?: ThemeName;
  voice?: string;
  speed?: number;
  format?: VideoFormat;
  music?: string;
  captions?: {
    enabled?: boolean;
    style?: string;
  };
  scenes: SceneManifestItem[];
}

export interface CaptionWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface SceneTiming {
  id: string;
  index: number;
  startMs: number;
  endMs: number;
}

export type BeatTiming = SceneTiming;

export interface CaptionsData {
  audioFile?: string;
  sfxFile?: string | null;
  provider?: string;
  voice?: string;
  durationMs: number;
  durationSec?: number;
  words: CaptionWord[];
  scenes: SceneTiming[];
}

export interface CameraKeyframe {
  ms: number;
  position: [number, number, number];
  lookAt: [number, number, number];
  fov?: number;
}

export interface WorldComponentProps {
  manifest: VideoManifest;
  beats: BeatTiming[];
  currentMs: number;
  frame: number;
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
  isVertical: boolean;
  theme: ThemePalette;
}

export type WorldComponent = React.FC<WorldComponentProps>;

export type ExplainerProps = {
  manifest: VideoManifest;
  captions?: CaptionsData;
  audioFile?: string;
  sfxFile?: string;
  musicFile?: string;
};
