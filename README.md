# Explainer Video (`explainer-video`)

An open-source AI Agent Skill that turns any topic, article, or concept into a polished ~30-second explainer video with **bespoke React + Three.js motion graphics**, **free local Kokoro TTS narration**, **synthesized zero-license SFX**, and **word-synced captions**.

## Architecture

- **Unified Scaffold-First Multi-Agent Studio Pipeline (`Writer ↔ Director → Kokoro TTS → Deterministic Scaffold → Early Editor → Parallel Animator Swarm → Final Editor Cut → Director Vision QA`)** — shared identically across both Local Studio Mode and Harness Studio Mode:
  1. **Writer & Director Alignment (1 Bounded Round)**: The **Writer Agent** drafts the narration (`script-draft.json`), the **Director Agent** designs the grounded `Y = 0` storyboard (`storyboard.json`) with named `anchors`, `palette`, canonical `sharedProps`, and per-scene `startState → endState` handoff pose contracts, and the Writer locks `manifest.json` in one pass.
  2. **Kokoro TTS & SFX**: Generates narration audio (`narration.wav`), SFX (`sfx.wav`), and exact per-beat/per-word timings (`captions.json`) upfront so every downstream agent builds to exact timestamps.
  3. **Deterministic Scaffold + Early Editor (`props.tsx` + `World.tsx`)**: `scaffold_project.mjs` emits guaranteed-compiling boilerplate (`index.ts`, `scenes/types.ts`, scene stubs, crisp non-ghosting `isActive` beat switching, properly centered `<KineticLabel>`s, and strictly ascending `<CameraRig>` keyframes wired to `captions.json`). The **Early Editor** then builds the canonical reusable 3D prop library and `<SharedStage />` in `props.tsx` and verifies `tsc --noEmit` *before* any Animator starts—eliminating cross-scene prop drift and geometry mismatches.
  4. **Parallel Animator Swarm (`scenes/Scene1.tsx`..`SceneN.tsx`)**: Runs Animator sub-agents concurrently (`animatorConcurrency` in Local Mode, parallel subagents in Harness Mode), each importing identical reusable props & `ANCHORS` from `../props` and honoring exact `startState → endState` handoff poses.
  5. **Final Editor Cut & Director Vision QA (1 Pass Default)**: The **Editor** refines cross-scene camera sweeps/transitions, `render_video.mjs` renders `0.5×` scene (`scene-*.png`) and boundary transition stills (`transition-*.png`), and the **Director** inspects them visually with bounded reasoning (`reasoningBudgetTokens`) to dispatch targeted Animator/Editor fixes (plus `thinking=false` `tsc`/runtime self-healing) before `1080p` MP4 export.
- **Model Parity & Fast Reasoning Budgets**:
  - **Local Studio Mode (`local-autonomous`)**: Defaults to `reasoningBudgetTokens: 1500` (~25% of uncapped reasoning), `maxWriterDirectorRounds: 1`, `maxPolishAttempts: 1` (configurable up to `2+`), and `maxFixAttempts: 3`.
  - **Harness Studio Mode (`harness`: Gemini, Claude, Codex)**: Runs the exact same scaffold-first multi-agent stages and artifact contract in [SKILL.md](./skills/explainer-video/SKILL.md), using real subagents when supported by the harness (with graceful sequential role fallback) and the same `1`-pass Vision QA default cap.
- **10 Selectable Explainer Styles**: Choose from `kurzgesagt-3d` (default), `2.5d-parallax`, `isometric`, `motion-graphics`, `2d-storytelling`, `whiteboard`, `kinetic-typography`, `comic-book`, `claymation-stopmotion`, or `mixed-media-collage` (see [styles.md](./skills/explainer-video/references/styles.md)).

### Multi-Agent Studio Workflow

```mermaid
flowchart TD
    Topic["User Topic & Visual Style"] --> Writer

    subgraph Align["1. Script & Storyboard Alignment (1 Bounded Round)"]
        Writer["Writer Agent: Drafts script-draft.json"] --> DirectorPlan["Director Agent: Designs Y=0 storyboard.json (anchors, sharedProps, startState/endState)"]
        DirectorPlan -->|"Visual & pacing notes"| WriterLock["Writer Agent: Locks manifest.json"]
    end

    WriterLock --> TTS["2. Kokoro TTS & SFX: narration.wav, sfx.wav, captions.json"]
    TTS --> Scaffold["3a. Deterministic Scaffold (scaffold_project.mjs): index.ts, scenes/types.ts, World.tsx, starter props.tsx"]
    Scaffold --> EarlyEditor["3b. Early Editor Agent: Authors reusable props.tsx & SharedStage + Early tsc Check"]

    subgraph Swarm["4. Parallel Animator Swarm (imports ../props, honors startState -> endState)"]
        direction LR
        A1["Animator 1 -> scenes/Scene1.tsx"]
        A2["Animator 2 -> scenes/Scene2.tsx"]
        AN["Animator N -> scenes/SceneN.tsx"]
    end

    EarlyEditor -->|"Verified props.tsx + World.tsx contract"| A1
    EarlyEditor -->|"Verified props.tsx + World.tsx contract"| A2
    EarlyEditor -->|"Verified props.tsx + World.tsx contract"| AN

    A1 --> FinalEditor
    A2 --> FinalEditor
    AN --> FinalEditor

    FinalEditor["5. Final Editor Cut: Polishes CameraRig, Transitions & Audio Sync in World.tsx"] --> Check{"tsc --noEmit & 0.5x Stills Render"}

    Check -->|"TS / R3F error (up to maxFixAttempts)"| SelfHeal["Self-Heal Pass (thinking=false)"]
    SelfHeal --> Check

    Check -->|"scene-*.png & transition-*.png"| DirectorQA{"6. Director Vision QA (Default: 1 Pass, Multimodal + Bounded Reasoning)"}

    DirectorQA -->|"Targeted scene fixes (up to maxPolishAttempts)"| Swarm
    DirectorQA -->|"Camera / stage / shared prop fixes"| FinalEditor
    DirectorQA -->|"Approved"| FinalMP4["7. Final 1080p MP4 Export"]
```

## Sample Videos

All three sample videos below were generated from the exact same prompt using the unified **Scaffold-First Multi-Agent Studio** pipeline (`motion-graphics` visual style, `editorial-warm` theme, `16:9`, `1080p`, local Kokoro `af_heart` TTS + synthesized SFX + word-highlight captions) so you can compare all models apples-to-apples under the same contract:

> **Prompt:** `Create a 30 second animated video about "How to cook an omelette French Style"`

| Model & Run Details | Final Frame |
| :--- | :--- |
| **1. Gemini** (`harness`)<br />**Video:** [`french-omelette-gemini.mp4`](./sample-videos/french-omelette-gemini.mp4)<br />**Specs:** `27.05s` · `8.6 MB` · ~7 min<br />**Pipeline:** Unified Scaffold-First Multi-Agent Studio — `6` beats (`79` words), Writer ↔ Director alignment, Early Editor `props.tsx`, `6`-scene Animator swarm (`Scene1..6.tsx`), Final Editor `World.tsx`, `11` QA stills (`6` scenes + `5` transitions) | <a href="./sample-videos/french-omelette-gemini.mp4"><img src="./sample-videos/french-omelette-gemini-last-frame.png" width="880" alt="Gemini final frame" /></a> |
| **2. Claude** (`harness`)<br />**Video:** [`french-omelette-claude.mp4`](./sample-videos/french-omelette-claude.mp4)<br />**Specs:** `27.73s` · `7.7 MB` · —<br />**Pipeline:** Unified Scaffold-First Multi-Agent Studio — `6` beats (`84` words), Writer ↔ Director alignment, Early Editor `props.tsx`, `6`-scene Animator swarm (`Scene1..6.tsx`), Final Editor `World.tsx`, `11` QA stills (`6` scenes + `5` transitions) | <a href="./sample-videos/french-omelette-claude.mp4"><img src="./sample-videos/french-omelette-claude-last-frame.png" width="880" alt="Claude final frame" /></a> |
| **3. Local Qwen 3.8 27B** (`local-autonomous`)<br />**Video:** [`french-omelette-local-qwen.mp4`](./sample-videos/french-omelette-local-qwen.mp4)<br />**Specs:** `26.40s` · `5.6 MB` · ~23 min<br />**Pipeline:** Unified Scaffold-First Multi-Agent Studio — `5` beats (`75` words), Writer ↔ Director alignment, Early Editor `props.tsx`, `5`-scene Animator swarm (`Scene1..5.tsx`), Final Editor `World.tsx`, `9` QA stills (`5` scenes + `4` transitions), plus `1` Director Vision QA + targeted Animator/Editor revision pass | <a href="./sample-videos/french-omelette-local-qwen.mp4"><img src="./sample-videos/french-omelette-local-qwen-last-frame.png" width="880" alt="Local Qwen 3.8 27B final frame" /></a> |

> **Fair Comparison Note:** All three sample videos are **end-to-end autonomous runs** using the exact same **Scaffold-First Multi-Agent Studio** contract (`Writer ↔ Director → Kokoro TTS → scaffold_project.mjs → Early Editor props.tsx → Parallel Animator Swarm → Final Editor Cut → Director Vision QA`). Because each model's Writer Agent authored its own script (`6` beats / `79` words for Gemini, `6` beats / `84` words for Claude, and `5` beats / `75` words for Local Qwen), these samples compare full-studio autonomy (copywriting + visual direction + 3D animation). To isolate visual direction & animation quality on identical narration and audio timings, pass `--script <file>` or `--manifest <file>`.
>
> The **Local Qwen 3.8 27B** run completed autonomously end-to-end in ~23 minutes (`19:48Z`–`20:11Z`), including 1 full Director Vision QA pass that caught rotated pan/bowl torus rims and dispatched targeted Animator (`Scene2`, `Scene3`, `Scene5`) + Editor fixes before exporting `french-omelette-local-qwen.mp4`. *(Claude was generated across resumed sessions and exported in final pass, so total wall-clock time is omitted.)*

> **Tip on Open-Source Vision Models for Local Studio Mode:** Because the **Director Vision QA** and targeted **Animator/Editor revision** stages rely heavily on inspecting rendered `0.5×` 3D stills for spatial grounding, camera framing, and object overlap while generating React/Three.js code, open-source models specifically tuned for **vision-language (multimodal) reasoning** can produce noticeably stronger visual QA and geometry fixes than general-purpose checkpoints. Top open-weight vision models to try on Hugging Face include:
> 1. **[Qwen/Qwen2.5-VL-72B-Instruct](https://huggingface.co/Qwen/Qwen2.5-VL-72B-Instruct)** — High-accuracy spatial/temporal visual reasoning, dynamic resolution, and strong structured output/coding support (widely supported in vLLM, Ollama, and llama.cpp).
> 2. **[OpenGVLab/InternVL3-78B](https://huggingface.co/OpenGVLab/InternVL3-78B)** — Native multimodal pretraining with fine-grained spatial localization, object counting, and high-resolution image tiling ideal for catching 3D clipping or floating artifacts.
> 3. **[google/gemma-3-27b-it](https://huggingface.co/google/gemma-3-27b-it)** — Compact workstation-friendly 27B multimodal model with a 128K context window and strong visual-linguistic instruction adherence.

## Providing Your Own Script (Verbatim Script & Locked Manifest Mode)

By default, the **Writer Agent** drafts the narration automatically from a short topic so you don't have to write copy. When you already have exact voiceover copy—or want multiple models to direct and animate the **exact same narrative**—you can provide your own script instead:

- **In Harness Mode (Gemini, Claude, Codex)**: Paste the script directly in your prompt (e.g., *"Run `explainer-video` with this exact script: ..."*). The skill segments your paragraphs or sentences **verbatim** into `manifest.json` (`verifyVerbatimSegments` checks every word so nothing is rewritten, added, or dropped), generates Kokoro TTS + word-synced captions, and runs the full **Director → Deterministic Scaffold → Early Editor (`props.tsx`) → Animator Swarm → Final Editor → Director Vision QA** pipeline around your locked beats.
- **In Local Studio Mode (`run_local_pipeline.mjs`)**: Pass `--script path/to/script.txt` (with an automatic verbatim guard + deterministic splitter fallback), or pass `--manifest path/to/manifest.json` to skip the Writer completely and automatically reuse sibling `narration.wav` + `captions.json` for millisecond-identical cross-model benchmarks (`--regenerate-audio` forces fresh TTS).

### Example User-Provided Script (`81` words, `6` beats)

```text
A true French omelette is pale, glossy, and custardy inside—never browned.

Crack three cold eggs with a pinch of salt and whisk until completely smooth.

Melt a generous knob of butter in a skillet over gentle medium-low heat.

Pour in the eggs, shaking the pan while stirring rapidly to build tiny curds.

Pull it off the heat while the center stays wet and smooth it flat.

Roll it seam-side down onto a warm plate, brush with butter, and scatter chives.
```

| Model & Run Details | Final Frame |
| :--- | :--- |
| **Gemini — Verbatim User Script** (`harness`)<br />**Video:** [`french-omelette-gemini-script.mp4`](./sample-videos/french-omelette-gemini-script.mp4)<br />**Specs:** `26.69s` · `8.2 MB` · `motion-graphics` (`editorial-warm`)<br />**Pipeline:** Verbatim Script Lock (`81/81` exact words across `6` beats, zero Writer rewriting) → Kokoro TTS → Director `storyboard.json` (`5` `Y = 0` station anchors, `8` shared props) → Early Editor `props.tsx` → `6`-scene Animator swarm (`Scene1..6.tsx`) → Final Editor `World.tsx` → `1` Director Vision QA polish pass (`11` QA stills) | <a href="./sample-videos/french-omelette-gemini-script.mp4"><img src="./sample-videos/french-omelette-gemini-script-last-frame.png" width="880" alt="Gemini verbatim script final frame" /></a> |

## Model Configuration (File-Based Local Config vs. Harness)

Instead of pasting endpoint URLs or API keys into chat, the skill uses a gitignored local config file `.explainer-video.json` (modeled on [model-config.example.json](./skills/explainer-video/model-config.example.json)). On initial setup in an agent harness, the skill runs `--init` and gives you a clickable link to open `.explainer-video.json` in your editor—no secrets ever enter chat history.

If you don't configure a local model (or run `--reset`), the skill seamlessly uses whichever model is already active in your harness (Gemini, Claude, Codex, etc.).

```bash
# 1. Create .explainer-video.json in the project root (gitignored, 0600 permissions)
node skills/explainer-video/scripts/configure_model.mjs --init

# Or create a shared global config in ~/.config/explainer-video/config.json across repos
node skills/explainer-video/scripts/configure_model.mjs --init --global

# 2. Edit the generated JSON file in your editor to set baseUrl, model, apiKey, and boolean flags
# 3. Verify the configured endpoint, inspect masked config, or switch back to harness
node skills/explainer-video/scripts/configure_model.mjs --show
node skills/explainer-video/scripts/configure_model.mjs --test
node skills/explainer-video/scripts/configure_model.mjs --reset
```

### `.explainer-video.json` Schema & Capability Flags

```json
{
  "provider": "openai-api-compatible",
  "baseUrl": "http://localhost:11434/v1",
  "model": "YOUR_MODEL_NAME",
  "apiKey": "local",
  "enableWriterAgent": true,
  "maxWriterDirectorRounds": 1,
  "enableMultiAgentSwarm": true,
  "animatorConcurrency": 2,
  "reasoningBudgetTokens": 1500,
  "enableVision": true,
  "enableThinking": true,
  "enableVisionThinking": true,
  "enableLocalSelfHeal": true,
  "enablePolishPass": true,
  "verboseLogs": true,
  "maxFixAttempts": 3,
  "maxPolishAttempts": 1
}
```

| Key | Default | Description |
| :--- | :--- | :--- |
| `enableWriterAgent` | `true` | Runs the Writer Agent to draft narration from the prompt, align with the Director's storyboard, and lock `manifest.json`. |
| `maxWriterDirectorRounds` | `1` | Caps Writer ↔ Director negotiation to 1 bounded alignment round (`0` skips Writer alignment and lets Director write `manifest.json` in 1 call). |
| `enableMultiAgentSwarm` | `true` | Enables the scaffold-first Early Editor (`props.tsx` + `World.tsx`) → Parallel Animator Swarm (`scenes/Scene*.tsx`) → Final Editor Cut → Director Vision Review pipeline (pass `--single-agent` to bypass). |
| `animatorConcurrency` | `2` | Number of Animator sub-agents running concurrently in the swarm (minimum `1`, default `2`). |
| `reasoningBudgetTokens` | `1500` | Caps local model internal reasoning per call (~25% of uncapped runs, minimum `256`) so agents stay fast and focused while automatically retrying with `thinking=false` if a call ever hits its budget. |
| `enableVision` | `true` | Sends rendered `scene-*.png` and `transition-*.png` QA stills to the Director (and targeted Animators/Editor on revisions) via multimodal `image_url` inputs (falls back automatically to code-only QA on HTTP 400/422). |
| `enableThinking` | `true` | Enables bounded reasoning (`reasoningBudgetTokens`) for Writer, Director, Early/Final Editor, and Animator sub-agents (mechanical `tsc`/runtime fixes always use fast `thinking=false`). |
| `enableVisionThinking` | `true` | Enables bounded reasoning when the Director/sub-agents visually inspect rendered QA stills. |
| `enableLocalSelfHeal` | `true` | Feeds `npx tsc --noEmit` and R3F runtime render errors back into the local model automatically (up to `maxFixAttempts`). |
| `enablePolishPass` | `true` | Enables the Director visual QA + targeted Animator/Editor revision loop (up to `maxPolishAttempts` rounds, with automatic snapshot rollback on failure). |
| `verboseLogs` | `true` | Streams live `[Orchestrator -> <model>]` prompts and `[Local Model Reasoning]` tokens to `stderr` (harness task logs), saves the full Markdown transcript to `videos/<slug>/local-conversation.md`, and includes compact `conversationLog` highlights in output. |
| `maxFixAttempts` | `3` | Maximum TypeScript/runtime self-heal retries per check on the local model. |
| `maxPolishAttempts` | `1` | Maximum Director QA review/revision iterations (default `1` for parity across Local and Harness modes; set `2+` for extra polish passes or `0` to skip). |

- **Discovery order**: `--config <path>` / `EXPLAINER_VIDEO_CONFIG` (`VIDEO_EXPLAINER_CONFIG` legacy fallback) → `./.explainer-video.json` (or `.video-explainer.json` legacy fallback) → `~/.config/explainer-video/config.json` (or `~/.config/video-explainer/config.json` legacy fallback) → harness default (`--reset` switches `provider` to `harness`).
- **Environment variable overrides**: `EXPLAINER_VIDEO_CONFIG`, `EXPLAINER_VIDEO_PROVIDER`, `EXPLAINER_VIDEO_BASE_URL`, `EXPLAINER_VIDEO_MODEL`, `EXPLAINER_VIDEO_API_KEY`, `EXPLAINER_VIDEO_ENABLE_WRITER_AGENT`, `EXPLAINER_VIDEO_MAX_WRITER_DIRECTOR_ROUNDS`, `EXPLAINER_VIDEO_ENABLE_MULTI_AGENT_SWARM`, `EXPLAINER_VIDEO_ANIMATOR_CONCURRENCY`, `EXPLAINER_VIDEO_REASONING_BUDGET_TOKENS`, `EXPLAINER_VIDEO_ENABLE_VISION`, `EXPLAINER_VIDEO_ENABLE_THINKING`, `EXPLAINER_VIDEO_ENABLE_VISION_THINKING`, `EXPLAINER_VIDEO_ENABLE_LOCAL_SELF_HEAL`, `EXPLAINER_VIDEO_ENABLE_POLISH_PASS`, `EXPLAINER_VIDEO_VERBOSE_LOGS`, `EXPLAINER_VIDEO_MAX_FIX_ATTEMPTS`, and `EXPLAINER_VIDEO_MAX_POLISH_ATTEMPTS` (legacy `VIDEO_EXPLAINER_*` names also remain supported).

### Common Local Server Presets

| Server | Typical Base URL | Default API Key |
| :--- | :--- | :--- |
| **Ollama** | `http://localhost:11434/v1` | `ollama` (any non-empty string) |
| **LM Studio** | `http://localhost:1234/v1` | `lm-studio` |
| **vLLM** | `http://localhost:8000/v1` | Configured `--api-key` or `local` |
| **llama.cpp (`llama-server`)** | `http://localhost:8080/v1` | `local` |

### Autonomous Local Pipeline Usage

Once `.explainer-video.json` is saved, run the full studio pipeline with one command:

```bash
# New video from topic (Writer <-> Director -> Kokoro TTS -> Deterministic Scaffold -> Early Editor -> Animator Swarm -> Final Editor -> Director Vision QA -> 1080p MP4)
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --topic "How solar panels work" \
  --style kurzgesagt-3d \
  --format 16:9

# New video from a plain-text script (locks exact words verbatim, auto-segments into 4-7 beats)
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --script path/to/script.txt \
  --style kurzgesagt-3d \
  --format 16:9

# New video from a locked manifest.json (skips Writer, reuses sibling narration.wav & captions.json if present)
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --manifest videos/french-omelette-gemini/manifest.json \
  --slug french-omelette-benchmark-qwen

# Revise an existing project using only the local model
node skills/explainer-video/scripts/run_local_pipeline.mjs \
  --project videos/how-solar-panels-work \
  --feedback "Brighten the sky contrast and enlarge the electron flow arrows"
```

Useful flags: `--script <file>`, `--manifest <file>`, `--regenerate-audio`, `--skip-polish`, `--stills-only`, `--single-agent`, `--verbose`, `--quiet`, `--config <path>`, `--dry-run`.

## Prerequisites

- **Node.js 20+** (Remotion bundles its own headless Chromium and FFmpeg)
- **uv** (`https://docs.astral.sh/uv/`) for zero-setup Python execution

## Quickstart (Manual / Harness Pipeline)

### 1. Install Remotion Template Dependencies

```bash
cd skills/explainer-video/template
npm install
```

### 2. Generate Local Kokoro Narration, SFX & Captions

```bash
uv run skills/explainer-video/scripts/generate_narration.py \
  --manifest videos/<slug>/manifest.json \
  --out-dir videos/<slug>
```

### 3. Generate Deterministic Scaffold (`index.ts`, `World.tsx`, `props.tsx`, `scenes/`)

```bash
node skills/explainer-video/scripts/scaffold_project.mjs \
  --project videos/<slug> \
  --force
```

### 4. Typecheck, QA Stills (`--stills-only`), & Final MP4

```bash
# Typecheck only (used by local self-healing loop)
node skills/explainer-video/scripts/render_video.mjs \
  --project videos/<slug> \
  --typecheck-only

# Typecheck + render 0.5x scene & transition QA stills (compact output)
node skills/explainer-video/scripts/render_video.mjs \
  --project videos/<slug> \
  --stills-only

# Render full 16:9 1080p MP4
node skills/explainer-video/scripts/render_video.mjs \
  --project videos/<slug>
```

Optional flags:
- `--music path/to/track.mp3` — Add looping background music with automatic speech ducking
- `--gl swiftshader` — Override WebGL renderer (`angle`, `swiftshader`, `egl`, `vulkan`, `swangle`)
- `--align whisper` (on `generate_narration.py` with `uv run --with faster-whisper ...`) — Millisecond Whisper alignment
- `--provider openai|elevenlabs|gemini` — Optional BYOK cloud TTS voices

## Installing as an Agent Skill

This repository uses the portable Agent Skills format (`SKILL.md`, `scripts/`, `references/`, `template/`):

- **Antigravity / Codex / `.agents` discovery**: Symlink or copy `skills/explainer-video` into `.agents/skills/explainer-video` (already linked in this repo) or `~/.gemini/config/skills/explainer-video`.
- **Claude Code**: Symlink or copy `skills/explainer-video` into `.claude/skills/explainer-video` or `~/.claude/skills/explainer-video`.
- **Skills CLI**: `npx skills add <your-repo-url> --skill explainer-video`

## License

MIT — see [LICENSE](./LICENSE).
