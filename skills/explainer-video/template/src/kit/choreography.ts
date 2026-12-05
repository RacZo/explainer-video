import type { BeatTiming, CameraKeyframe } from './types';

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutBack(t: number): number {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export function lerpColorHex(hexA: string, hexB: string, t: number): string {
  const x = clamp01(t);
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    const full =
      clean.length === 3
        ? clean
            .split('')
            .map((c) => c + c)
            .join('')
        : clean;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const toHex = (v: number) =>
    Math.round(clamp01(v / 255) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(lerp(r1, r2, x))}${toHex(lerp(g1, g2, x))}${toHex(lerp(b1, b2, x))}`;
}

export function beatProgress(currentMs: number, beat?: BeatTiming): number {
  if (!beat) {
    return 0;
  }
  const span = Math.max(1, beat.endMs - beat.startMs);
  return clamp01((currentMs - beat.startMs) / span);
}

export function beatEnvelope(
  currentMs: number,
  startMs: number,
  endMs: number,
  fadeInMs = 380,
  fadeOutMs = 380,
): number {
  if (currentMs <= startMs || currentMs >= endMs) {
    return 0;
  }
  const inAlpha = fadeInMs > 0 ? clamp01((currentMs - startMs) / fadeInMs) : 1;
  const outAlpha = fadeOutMs > 0 ? clamp01((endMs - currentMs) / fadeOutMs) : 1;
  return Math.min(inAlpha, outAlpha);
}

export interface SampledCamera {
  position: [number, number, number];
  lookAt: [number, number, number];
  fov: number;
}

export function sampleCameraTrack(
  keyframes: CameraKeyframe[],
  currentMs: number,
): SampledCamera {
  if (keyframes.length === 0) {
    return { position: [0, 2, 10], lookAt: [0, 0, 0], fov: 45 };
  }
  if (keyframes.length === 1 || currentMs <= keyframes[0].ms) {
    const k = keyframes[0];
    return { position: k.position, lookAt: k.lookAt, fov: k.fov ?? 45 };
  }
  const last = keyframes[keyframes.length - 1];
  if (currentMs >= last.ms) {
    return { position: last.position, lookAt: last.lookAt, fov: last.fov ?? 45 };
  }

  for (let i = 0; i < keyframes.length - 1; i += 1) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    if (currentMs >= a.ms && currentMs <= b.ms) {
      const span = Math.max(1, b.ms - a.ms);
      const t = easeInOutCubic((currentMs - a.ms) / span);
      return {
        position: lerpVec3(a.position, b.position, t),
        lookAt: lerpVec3(a.lookAt, b.lookAt, t),
        fov: lerp(a.fov ?? 45, b.fov ?? 45, t),
      };
    }
  }

  return { position: last.position, lookAt: last.lookAt, fov: last.fov ?? 45 };
}
