# Kit API, Choreography & Design Guide

## 1. Core Motion & Pacing Rules

1. **Continuous World, Not Slides**: Export a single `World` (`WorldComponent`) spanning the entire video—never split into PowerPoint-like slides, boxed cards, bullet lists, `"STEP 1"` eyebrows, or Reel progress bars.
2. **Camera Never Stops**: Choreograph smooth multi-keyframe sweeps via `<CameraRig>` (orbit → dive → pan → crane → wide reveal) plus subtle organic drift (`driftAmplitude`).
3. **Persistent Morphing Objects**: Carry visual elements across beats (e.g., ocean vapor rises into growing clouds that rain onto mountains feeding a river back to sea).
4. **30s Pacing**: **70–85 spoken words** across **5–6 beats** (~27–33s at `speed: 1.05`). Keep 85–90%+ of the `16:9` frame purely visual.
5. **Deterministic Three.js**: Derive every transform from `currentMs`, `frame`, `fps`, and `beats`. Never mutate state inside `useFrame()`. Prefer `cylinderGeometry`, `torusGeometry`, `tubeGeometry`, and `ExtrudeGeometry` over `gl.LINES` or boxy terrain.

## 2. `videos/<slug>/manifest.json` & `index.ts`

```json
{
  "title": "How the Water Cycle Works",
  "topic": "The Water Cycle",
  "style": "kurzgesagt-3d",
  "theme": "kurzgesagt-cosmos",
  "voice": "af_heart",
  "speed": 1.05,
  "format": "16:9",
  "captions": { "enabled": true, "style": "word-highlight" },
  "scenes": [
    { "id": "hook", "sfx": "none", "narration": "..." },
    { "id": "evaporation", "sfx": "whoosh", "narration": "..." }
  ]
}
```

`videos/<slug>/index.ts` exports `{ World }` (`WorldComponent`), which receives `{ manifest, beats, currentMs, frame, fps, durationInFrames, width, height, isVertical, theme }`.

## 3. `@kit` Exact TypeScript Signatures

- **`<WorldCanvas width={width} height={height} theme={theme} skyTop={string} skyBottom={string} fogColor?={string} fogNear?={number} fogFar?={number} overlay?={ReactNode}>`**: Full-bleed `<ThreeCanvas>` + sky gradient. Always pass HTML overlays like `<KineticLabel>` inside `overlay={...}`, never as Three.js children!
- **`<CameraRig keyframes={CameraKeyframe[]} currentMs={number} frame={number} fps={number} driftAmplitude?={number} />`**: Must be placed inside `<WorldCanvas>` children. `CameraKeyframe = { ms, position: [x,y,z], lookAt: [x,y,z], fov? }`.
- **`<KurzgesagtMaterial color={string} shadowColor?={string} rimColor?={string} rimStrength?={number} rimPower?={number} opacity?={number} transparent?={boolean} flatShading?={boolean} side?={THREE.Side} />`**
- **`<OrganicWaveSurface t={number} position?={[x,y,z]} width?={number} depth?={number} deepColor?={string} midColor?={string} crestColor?={string} foamColor?={string} />`**
- **`<KineticLabel text={string} currentMs={number} startMs={number} endMs={number} top?={string} bottom?={string} left?={string} right?={string} align?={'left'|'center'|'right'} fontSize?={number} accentWord?={string} accentColor?={string} />`**
- **Helpers**:
  - `beatProgress(currentMs: number, beat?: BeatTiming): number`
  - `beatEnvelope(currentMs: number, startMs: number, endMs: number, fadeInMs?: number, fadeOutMs?: number): number`
  - `lerp(a, b, t)`, `lerpVec3(a, b, t)`, `lerpColorHex(hexA, hexB, t)`, `clamp01(v)`, `easeInOutCubic(t)`, `easeOutCubic(t)`, `easeOutBack(t)`, `sampleCameraTrack(keyframes, currentMs)`
- **`ThemePalette` fields (`theme`)**: `bg`, `bgSecondary`, `surface`, `surfaceBorder`, `text`, `textMuted`, `accent`, `accentSecondary`, `sun`, `coral`, `emerald`, `captionBg`, `captionActiveBg`, `captionActiveText` (note: use `theme.bg` / `theme.bgSecondary` for `skyTop` / `skyBottom`).
- **Themes (`getTheme`)**: `kurzgesagt-cosmos` (default), `kurzgesagt-daylight`, `kurzgesagt-sunset`, `midnight-neon`, `editorial-warm`, `blueprint-tech`, `emerald-studio`.
