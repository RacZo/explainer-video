---
name: explainer-video
description: >-
  Turns any topic, concept, article, or brief into a ~30-second motion graphics
  explainer video (MP4) across 10 curated visual styles (Kurzgesagt 3D, 2.5D
  parallax, isometric, motion graphics, 2D storytelling, whiteboard, kinetic
  typography, comic, claymation/stop-motion, mixed-media collage) with a
  unified scaffold-first Writer <-> Director -> Kokoro TTS -> Deterministic
  Scaffold -> Early Editor (props.tsx + World.tsx) -> Parallel Animator Swarm
  -> Final Editor Cut -> Director Vision QA workflow, free local Kokoro TTS
  narration, synthesized SFX, word-synced captions, and parity across local
  OpenAI-API-compatible models and harness models (Gemini, Claude, Codex).
---

# Explainer Video

Create a ~30-second **continuous motion graphics film** in `videos/<slug>/` using a unified **scaffold-first multi-agent studio pipeline** (`Writer ↔ Director → Kokoro TTS → Deterministic Scaffold → Early Editor → Parallel Animator Swarm → Final Editor Cut → Director Vision QA`) and **Remotion 4 + Three.js**.

```bash
test -d skills/explainer-video/template/node_modules || (cd skills/explainer-video/template && npm install)
```

## Unified Artifact Contract (All Models)

Every model — whether **Local Studio Mode** (`1A`) or **Harness Studio Mode** (`1B`) — produces the exact same project structure and runs the exact same contract-first stages so cross-model output and timing comparisons are apples-to-apples:

- `script-draft.json` — Writer Agent initial beat breakdown
- `storyboard.json` — Director Agent `Y = 0` stage plan, `anchors`, `palette`, `sharedProps`, and per-scene `startState` → `endState` handoff pose contracts
- `manifest.json` — Locked ~55–85 word narration script matching `storyboard.scenePlans` 1-for-1
- `narration.wav`, `sfx.wav`, `captions.json` — Kokoro TTS audio + exact beat/word timings
- `index.ts`, `scenes/types.ts`, `World.tsx` — Deterministically scaffolded via `scaffold_project.mjs` (guaranteed-compiling beat timing, crisp `isActive` non-ghosting handoffs, centered `<KineticLabel>`s, strictly ascending `<CameraRig>` timestamps)
- `props.tsx` — Canonical reusable parameterized 3D props (`PALETTE`, `ANCHORS`, `<SharedStage />`, and every prop from `storyboard.sharedProps`) authored by the **Early Editor** *before* Animators launch and verified with `tsc --noEmit`
- `scenes/Scene1.tsx`..`SceneN.tsx` — Built in parallel by Animator sub-agents importing shared props & anchors from `../props` and honoring `startState` → `endState` handoffs
- `stills/scene-*.png`, `stills/transition-*.png` — `0.5×` QA stills inspected by the Director (default **1 Vision QA + fix pass** across both modes, configurable via `maxPolishAttempts`)
- `<slug>.mp4` — Final `1080p` MP4 export

## Workflow

### 0. Detect Execution Mode & Confirm Visual Style

1. **Check Config**: Run `node skills/explainer-video/scripts/configure_model.mjs --show`.
   - **`executionMode === "local-autonomous"`** (`provider: "openai-api-compatible"` and configured, unless user explicitly requests Gemini/Claude/Codex): Run via **1A (Local Studio Mode)** so the local model executes all studio agents while the harness stays strictly a lightweight coordinator.
   - **`executionMode === "harness"`** (no local model configured, or user explicitly chose Gemini/Claude/Codex): Run via **1B (Harness Studio Mode)** using the exact same multi-agent stages and deterministic scaffold. To connect a local model instead, run `node skills/explainer-video/scripts/configure_model.mjs --init`, give the user a clickable `file://` link to `.explainer-video.json` (**never ask them to paste API keys into chat**), then verify with `--test`.
   - **Key Studio & Budget Flags in `.explainer-video.json`**:
     - `enableWriterAgent` (`true`) & `maxWriterDirectorRounds` (`1`): 1 bounded Writer ↔ Director alignment round.
     - `enableMultiAgentSwarm` (`true`) & `animatorConcurrency` (`2`): Early Editor establishes `props.tsx` + `World.tsx` (verified via early `tsc`), parallel Animator sub-agents build `scenes/Scene1.tsx`..`SceneN.tsx`, then Final Editor polishes transitions.
     - `reasoningBudgetTokens` (`1500`): caps local model reasoning per call to ~25% of uncapped runs; mechanical `tsc` and runtime fixes run with `thinking: false`.
     - `enableVision` (`true`) & `enableVisionThinking` (`true`): Director and targeted Animators/Editor inspect `0.5×` scene + transition stills visually with bounded reasoning.
     - `enableLocalSelfHeal` (`true`, `maxFixAttempts: 3`) & `enablePolishPass` (`true`, `maxPolishAttempts: 1`): local error healing and 1 Director Vision QA + fix pass by default (raise `maxPolishAttempts` to `2+` for extra polish passes) with snapshot rollback.
     - `verboseLogs` (`true`): streams live logs to `stderr` and writes `videos/<slug>/local-conversation.md`.
2. **Optional Input Modes (Autonomous vs. Bring-Your-Own-Script / Locked Manifest)**:
   - **Autonomous Writer (Default)**: Pass a topic/brief and let the Writer Agent draft the ~55–85 word script and negotiate 5–6 beats with the Director.
   - **Plain-Text Script (`--script <file>` in 1A, or pasted script in chat in 1B)**: Segment the user's exact words into 4–7 visual beats **verbatim** (never rewrite, add, or drop words; deterministic fallback if LLM output drifts), then have the Director build `storyboard.json` from the locked beats.
   - **Locked Manifest (`--manifest <file>` in 1A, or user-provided `manifest.json` in 1B)**: Bypass the Writer Agent completely, have the Director design `storyboard.json` matching `manifest.scenes` 1-for-1, and automatically reuse sibling `narration.wav` + `captions.json` (plus `sfx.wav` if present) for zero-drift audio/timing benchmarks (`--regenerate-audio` forces fresh Kokoro TTS).
3. **Visual Style**: If unspecified, ask which of the 10 styles to use before generating (`kurzgesagt-3d` recommended):

`kurzgesagt-3d` *(default)* · `2.5d-parallax` · `isometric` · `motion-graphics` · `2d-storytelling` · `whiteboard` · `kinetic-typography` · `comic-book` · `claymation-stopmotion` · `mixed-media-collage`

### 1A. Local Studio Mode (`executionMode === "local-autonomous"`) — Coordinator Only

Keep the harness model **strictly as a lightweight coordinator** so all Writer, Director, Early Editor, Animator Swarm, Final Editor, self-heal, and Vision QA tokens go to your configured local model:

```bash
# Topic mode (autonomous Writer <-> Director -> full studio pipeline)
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --topic "<topic>" \
  --style <style> \
  --format 16:9

# Plain-text script mode (segments exact words verbatim, skips script rewriting)
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --script path/to/script.txt \
  --style <style> \
  --format 16:9

# Locked manifest mode (bypasses Writer, reuses sibling narration.wav + captions.json when present)
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --manifest path/to/manifest.json \
  --slug <target-slug>
```

For follow-up edits, run revisions through the local model too:

```bash
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --project videos/<slug> \
  --feedback "<requested visual, physics, transition, or narration changes>"
```

**Coordinator Token-Saving Rules:**
- **DO NOT** read, inspect, or edit `props.tsx`, `World.tsx`, or `scenes/Scene*.tsx` with the harness model.
- **DO NOT** debug `tsc` or R3F runtime errors with the harness model.
- **DO NOT** open QA PNG stills with harness multimodal tokens.
- Deliver `videoPath`, `stills`, `transcriptPath` (`videos/<slug>/local-conversation.md`), `storyboardPath`, `propsPath`, `sceneFiles`, compact `conversationLog` highlights, `durationSec`, `style`, and `model` using clickable `file://` links.

### 1B. Harness Studio Mode (`executionMode === "harness"`) — Unified Multi-Agent Parity

When running directly on **Gemini, Claude, Codex, or other harness models**, follow the **exact same stages and artifact contract** as Local Studio Mode — delegating role passes to real subagents (e.g., `invoke_subagent`) whenever your harness supports subagent delegation, or running the exact same role passes sequentially if subagents are unavailable (keep reasoning concise and obey the 1-round alignment + 1-pass Vision QA default caps):

1. **Writer ↔ Director Alignment (1 Bounded Round)**:
   - **Writer** drafts `videos/<slug>/script-draft.json` (5–6 beats, ~55–85 spoken words, concrete 3D visual actions).
   - **Director** designs `videos/<slug>/storyboard.json` (see [styles.md](./references/styles.md) and [kit-api.md](./references/kit-api.md)): `sharedEnvironment` (`skyTop`, `skyBottom`, `groundColor`, `groundShadow`), `anchors` on `Y = 0`, `palette`, `sharedProps` list, and per-scene `startState` / `endState` handoff poses + `cameraStart`/`cameraEnd` + `kineticLabel`.
   - **Writer** locks `videos/<slug>/manifest.json` matching `storyboard.scenePlans` 1-for-1.
2. **Generate Audio First**:
   ```bash
   uv run skills/explainer-video/scripts/generate_narration.py \
     --manifest videos/<slug>/manifest.json \
     --out-dir videos/<slug>
   ```
3. **Deterministic Scaffold + Early Editor (`props.tsx` & `World.tsx`)**:
   - Generate guaranteed-compiling boilerplate wired to `captions.json` and `storyboard.json`:
     ```bash
     node skills/explainer-video/scripts/scaffold_project.mjs --project videos/<slug> --force
     ```
   - **Early Editor** (subagent or role pass) populates `videos/<slug>/props.tsx` with `PALETTE`, `ANCHORS`, `<SharedStage />` (`Y = 0` countertop, lighting, backdrop), and every parameterized reusable prop from `storyboard.sharedProps`, plus any `World.tsx` camera/sky polish (preserving `isActive` crisp handoffs and `left="0" right="0"` centered labels).
   - Verify the early contract compiles before launching Animators:
     ```bash
     node skills/explainer-video/scripts/render_video.mjs --project videos/<slug> --typecheck-only
     ```
4. **Parallel Animator Swarm (`scenes/Scene1.tsx`..`SceneN.tsx`)**:
   - Launch parallel Animator subagents (one per scene, or batches of 2–3 when subagents are supported; sequential otherwise). Each Animator reads `props.tsx`, `scenes/types.ts`, its `storyboard.scenePlans[i]` (`startState` → `endState`), and exact `captions.json` timing, imports shared props & `ANCHORS` from `../props`, and writes only `videos/<slug>/scenes/SceneN.tsx`.
5. **Final Editor Cut & QA Stills**:
   - **Editor** reviews `World.tsx`, `props.tsx`, and `scenes/Scene1..N.tsx` together, refining camera sweeps or shared prop continuity if needed, then runs:
     ```bash
     node skills/explainer-video/scripts/render_video.mjs --project videos/<slug> --stills-only
     ```
6. **Director Vision QA (Default: Max 1 QA Pass + Max 1 Fix Pass)** & Final Render:
   - **Director** inspects `0.5×` `scene-*.png` and `transition-*.png` stills once (checking grounding on `Y = 0`, zero clipping, and `startState → endState` transition continuity).
   - If critical issues exist, dispatch targeted Animator (`scenes/SceneN.tsx`) and/or Editor (`World.tsx` / `props.tsx`) fixes in 1 pass, then render the final `1080p` MP4:
     ```bash
     node skills/explainer-video/scripts/render_video.mjs --project videos/<slug> --stills
     ```
