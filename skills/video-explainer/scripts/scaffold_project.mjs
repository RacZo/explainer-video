#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCENE_TYPES_SOURCE = `import type { BeatTiming, ThemePalette } from '@kit';

export interface SceneProps {
  currentMs: number;
  beat: BeatTiming;
  progress: number;
  envelope: number;
  frame: number;
  fps: number;
  theme: ThemePalette;
}
`;

function parseArgs(argv) {
  const args = { force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--force') {
      args.force = true;
    } else if (flag.startsWith('--')) {
      const key = flag.slice(2);
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error(`Missing value for --${key}`);
      }
      args[key] = val;
      i += 1;
    }
  }
  if (!args.project) {
    throw new Error('Usage: scaffold_project.mjs --project <videos/slug> [--force]');
  }
  return args;
}

function toVec3(val, fallback) {
  if (Array.isArray(val) && val.length === 3 && val.every((n) => Number.isFinite(Number(n)))) {
    return [Number(val[0]), Number(val[1]), Number(val[2])];
  }
  return fallback;
}

function normalizeAlign(pos) {
  const raw = String(pos || 'top-center').toLowerCase();
  if (raw.includes('left')) return 'left';
  if (raw.includes('right')) return 'right';
  return 'center';
}

function titleFromId(id, idx) {
  const cleaned = String(id || `Scene ${idx + 1}`)
    .replace(/[-_]+/g, ' ')
    .trim();
  return cleaned
    .split(/\s+/)
    .slice(0, 4)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function buildCameraKeyframes(scenePlans, beatTimings, totalMs) {
  const raw = [];
  const count = Math.max(scenePlans.length, beatTimings.length, 1);
  for (let i = 0; i < count; i += 1) {
    const plan = scenePlans[i] || {};
    const timing = beatTimings[i] || {
      startMs: Math.round((i / count) * totalMs),
      endMs: Math.round(((i + 1) / count) * totalMs),
    };
    const startPos = toVec3(plan?.cameraStart?.position, [0, 3.0, 6.8]);
    const startLook = toVec3(plan?.cameraStart?.lookAt, [0, 0.5, 0]);
    const endPos = toVec3(plan?.cameraEnd?.position, [startPos[0] + 0.4, Math.max(2.2, startPos[1] - 0.2), Math.max(4.4, startPos[2] - 0.4)]);
    const endLook = toVec3(plan?.cameraEnd?.lookAt, startLook);

    const startMs = Math.max(0, Math.round(timing.startMs ?? 0));
    const endMs = Math.max(startMs + 100, Math.round(timing.endMs ?? startMs + 4000));
    const midMs = Math.round(startMs + (endMs - startMs) * 0.65);

    raw.push({ ms: startMs, position: startPos, lookAt: startLook, fov: Number(plan?.cameraStart?.fov) || 38 });
    if (i === count - 1) {
      raw.push({ ms: Math.max(midMs, endMs), position: endPos, lookAt: endLook, fov: Number(plan?.cameraEnd?.fov) || 38 });
    } else {
      raw.push({ ms: midMs, position: endPos, lookAt: endLook, fov: Number(plan?.cameraEnd?.fov) || 38 });
    }
  }

  // Enforce strictly increasing timestamps for CameraRig
  const deduped = [];
  for (const kf of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev) {
      deduped.push({ ...kf, ms: 0 });
    } else if (kf.ms > prev.ms) {
      deduped.push(kf);
    }
  }
  return deduped;
}

function buildLabelConfigs(manifestScenes, scenePlans) {
  return manifestScenes.map((scene, i) => {
    const plan = scenePlans[i] || {};
    const kl = plan.kineticLabel || {};
    const text = String(kl.text || titleFromId(scene.id, i)).trim();
    const words = text.split(/\s+/).filter(Boolean);
    const accentWord = String(kl.accentWord || words[words.length - 1] || '').trim();
    const align = normalizeAlign(kl.position);
    return {
      text,
      accentWord,
      align,
      top: '6%',
      ...(align === 'left'
        ? { left: '6%' }
        : align === 'right'
          ? { right: '6%' }
          : { left: '0', right: '0' }),
    };
  });
}

function buildStarterPropsSource(storyboard) {
  const anchors = storyboard?.anchors && typeof storyboard.anchors === 'object'
    ? storyboard.anchors
    : { center: [0, 0, 0] };
  const env = storyboard?.sharedEnvironment && typeof storyboard.sharedEnvironment === 'object'
    ? storyboard.sharedEnvironment
    : {};
  const palette = {
    skyTop: env.skyTop || '#232736',
    skyBottom: env.skyBottom || '#4C3B34',
    ground: env.groundColor || '#DFC7A7',
    groundShadow: env.groundShadow || '#B89772',
    accent: '#FFC83D',
    labelText: '#FFFDF7',
    ...(storyboard?.palette && typeof storyboard.palette === 'object' ? storyboard.palette : {}),
  };

  return `import React from 'react';
import { KurzgesagtMaterial } from '@kit';
import type { ThemePalette } from '@kit';

export type Vec3 = [number, number, number];

export const PALETTE = ${JSON.stringify(palette, null, 2)} as const;

export const ANCHORS: Record<string, Vec3> = ${JSON.stringify(anchors, null, 2)};

export interface SharedStageProps {
  currentMs: number;
  frame: number;
  fps: number;
  theme: ThemePalette;
}

/**
 * Shared persistent stage (countertop/ground top surface fixed at Y = 0, lighting, backdrop).
 * Populated by the Early Editor before parallel Animators build scenes/Scene1..N.tsx.
 */
export const SharedStage: React.FC<SharedStageProps> = () => {
  return (
    <group>
      <ambientLight intensity={0.62} color="#FFF3E0" />
      <directionalLight position={[5, 8, 5]} intensity={1.3} color="#FFF1D6" />
      <directionalLight position={[-5, 4, 2]} intensity={0.65} color="#FFD2A6" />
      {/* Ground / countertop slab with top surface strictly at Y = 0 */}
      <mesh position={[0, -0.15, 0]}>
        <boxGeometry args={[24, 0.3, 12]} />
        <KurzgesagtMaterial
          color={PALETTE.ground}
          shadowColor={PALETTE.groundShadow}
          rimColor="#FFF4E0"
          rimStrength={0.22}
          rimPower={2.2}
        />
      </mesh>
    </group>
  );
};
`;
}

function buildSceneStubSource(sceneIndex, sceneMeta, scenePlan) {
  const componentName = `Scene${sceneIndex}`;
  const label = scenePlan?.id || sceneMeta?.id || `scene-${sceneIndex}`;
  return `import React from 'react';
import type { SceneProps } from './types';

// Stub for ${componentName} (${label}) — replaced by Animator Sub-Agent #${sceneIndex}.
export const ${componentName}: React.FC<SceneProps> = ({ envelope }) => {
  return <group visible={envelope > 0.005} />;
};
`;
}

function buildWorldSource({ sceneCount, labelConfigs, cameraTrack }) {
  const imports = Array.from(
    { length: sceneCount },
    (_, i) => `import { Scene${i + 1} } from './scenes/Scene${i + 1}';`,
  ).join('\n');
  const sceneList = Array.from({ length: sceneCount }, (_, i) => `Scene${i + 1}`).join(', ');

  return `import React from 'react';
import { WorldCanvas, CameraRig, KineticLabel, clamp01 } from '@kit';
import type { BeatTiming, CameraKeyframe, WorldComponent } from '@kit';
import { PALETTE, SharedStage } from './props';
${imports}

type LabelConfig = {
  text: string;
  accentWord: string;
  top: string;
  left?: string;
  right?: string;
  align: 'left' | 'center' | 'right';
};

const SCENE_COMPONENTS = [${sceneList}] as const;

const LABEL_CONFIGS: LabelConfig[] = ${JSON.stringify(labelConfigs, null, 2)};

const CAMERA_TRACK: CameraKeyframe[] = ${JSON.stringify(cameraTrack, null, 2)};

export const World: WorldComponent = ({ beats, currentMs, frame, fps, width, height, theme }) => {
  const safeBeats: BeatTiming[] = beats.length
    ? beats
    : [{ id: 'scene-1', index: 0, startMs: 0, endMs: 30000 }];
  const lastIdx = safeBeats.length - 1;

  const beatEntries = safeBeats.map((beat, i) => {
    const duration = Math.max(1, beat.endMs - beat.startMs);
    const progress = clamp01((currentMs - beat.startMs) / duration);
    const isActive =
      i === lastIdx
        ? currentMs >= beat.startMs
        : i === 0
          ? currentMs < beat.endMs
          : currentMs >= beat.startMs && currentMs < beat.endMs;
    const envelope = isActive ? 1 : 0;
    const SceneComponent = SCENE_COMPONENTS[Math.min(i, SCENE_COMPONENTS.length - 1)];
    const label = LABEL_CONFIGS[Math.min(i, LABEL_CONFIGS.length - 1)];
    return { beat, i, progress, envelope, isActive, SceneComponent, label };
  });

  return (
    <WorldCanvas
      width={width}
      height={height}
      theme={theme}
      skyTop={PALETTE.skyTop}
      skyBottom={PALETTE.skyBottom}
      overlay={beatEntries.map(({ beat, label }) => {
        const labelEndMs = Math.max(beat.startMs + 400, beat.endMs - 140);
        return (
          <KineticLabel
            key={beat.id}
            text={label.text}
            currentMs={currentMs}
            startMs={beat.startMs}
            endMs={labelEndMs}
            top={label.top}
            left={label.left}
            right={label.right}
            align={label.align}
            fontSize={52}
            color={PALETTE.labelText}
            accentWord={label.accentWord}
            accentColor={PALETTE.accent}
          />
        );
      })}
    >
      <CameraRig
        keyframes={CAMERA_TRACK}
        currentMs={currentMs}
        frame={frame}
        fps={fps}
        driftAmplitude={0.04}
      />
      <SharedStage currentMs={currentMs} frame={frame} fps={fps} theme={theme} />
      {beatEntries
        .filter((entry) => entry.isActive)
        .map(({ beat, progress, envelope, SceneComponent }) => (
          <SceneComponent
            key={beat.id}
            currentMs={currentMs}
            beat={beat}
            progress={progress}
            envelope={envelope}
            frame={frame}
            fps={fps}
            theme={theme}
          />
        ))}
    </WorldCanvas>
  );
};
`;
}

export function scaffoldProject({ projectDir, force = false }) {
  const absDir = path.resolve(projectDir);
  const manifestPath = path.join(absDir, 'manifest.json');
  const storyboardPath = path.join(absDir, 'storyboard.json');
  const captionsPath = path.join(absDir, 'captions.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json at ${manifestPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const storyboard = fs.existsSync(storyboardPath)
    ? JSON.parse(fs.readFileSync(storyboardPath, 'utf-8'))
    : { scenePlans: [] };
  const captions = fs.existsSync(captionsPath)
    ? JSON.parse(fs.readFileSync(captionsPath, 'utf-8'))
    : { durationMs: 30000, scenes: [] };

  const manifestScenes = Array.isArray(manifest.scenes) ? manifest.scenes : [];
  if (manifestScenes.length === 0) {
    throw new Error('manifest.json must contain at least one scene.');
  }
  const scenePlans = Array.isArray(storyboard.scenePlans) ? storyboard.scenePlans : [];
  const beatTimings = Array.isArray(captions.scenes) ? captions.scenes : [];
  const totalMs = Number(captions.durationMs) || 30000;

  const scenesDir = path.join(absDir, 'scenes');
  fs.mkdirSync(scenesDir, { recursive: true });

  const written = [];

  const typesPath = path.join(scenesDir, 'types.ts');
  fs.writeFileSync(typesPath, SCENE_TYPES_SOURCE, 'utf-8');
  written.push(typesPath);

  const indexPath = path.join(absDir, 'index.ts');
  fs.writeFileSync(indexPath, "export { World } from './World';\n", 'utf-8');
  written.push(indexPath);

  const propsPath = path.join(absDir, 'props.tsx');
  if (force || !fs.existsSync(propsPath)) {
    fs.writeFileSync(propsPath, buildStarterPropsSource(storyboard), 'utf-8');
    written.push(propsPath);
  }

  for (let i = 0; i < manifestScenes.length; i += 1) {
    const stubPath = path.join(scenesDir, `Scene${i + 1}.tsx`);
    if (force || !fs.existsSync(stubPath)) {
      fs.writeFileSync(
        stubPath,
        buildSceneStubSource(i + 1, manifestScenes[i], scenePlans[i]),
        'utf-8',
      );
      written.push(stubPath);
    }
  }

  const labelConfigs = buildLabelConfigs(manifestScenes, scenePlans);
  const cameraTrack = buildCameraKeyframes(scenePlans, beatTimings, totalMs);
  const worldPath = path.join(absDir, 'World.tsx');
  if (force || !fs.existsSync(worldPath)) {
    fs.writeFileSync(
      worldPath,
      buildWorldSource({
        sceneCount: manifestScenes.length,
        labelConfigs,
        cameraTrack,
      }),
      'utf-8',
    );
    written.push(worldPath);
  }

  return {
    projectDir: absDir,
    sceneCount: manifestScenes.length,
    worldPath,
    indexPath,
    propsPath,
    typesPath,
    written,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const res = scaffoldProject({ projectDir: args.project, force: args.force });
  console.log(JSON.stringify(res, null, 2));
}
