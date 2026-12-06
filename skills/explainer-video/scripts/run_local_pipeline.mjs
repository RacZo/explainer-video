#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModelConfig, maskApiKey } from './configure_model.mjs';
import { generateProject, slugify } from './generate_project.mjs';
import { callLocalModel, resolveSafePath } from './local_llm.mjs';
import {
  runAnimatorSwarm,
  runDirectorPlan,
  runDirectorReview,
  runEarlyEditorScaffold,
  runEditorStitch,
  runWriterDraft,
  runWriterFinalLock,
  runWriterSegmentScript,
  writeSceneTypes,
} from './multi_agent_studio.mjs';
import { scaffoldProject } from './scaffold_project.mjs';

const CODE_FILE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const SKIP_WALK_DIRS = new Set(['node_modules', 'stills', '.git']);

function parseArgs(argv) {
  const args = {
    style: 'kurzgesagt-3d',
    format: '16:9',
    _styleExplicit: false,
    _formatExplicit: false,
    skipPolish: false,
    stillsOnly: false,
    dryRun: false,
    verbose: false,
    quiet: false,
    singleAgent: false,
    regenerateAudio: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--skip-polish') {
      args.skipPolish = true;
    } else if (flag === '--stills-only') {
      args.stillsOnly = true;
    } else if (flag === '--dry-run') {
      args.dryRun = true;
    } else if (flag === '--verbose') {
      args.verbose = true;
    } else if (flag === '--quiet') {
      args.quiet = true;
    } else if (flag === '--single-agent') {
      args.singleAgent = true;
    } else if (flag === '--regenerate-audio') {
      args.regenerateAudio = true;
    } else if (flag.startsWith('--')) {
      const key = flag.slice(2);
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error(`Missing value for --${key}`);
      }
      args[key] = val;
      if (key === 'style') {
        args._styleExplicit = true;
      } else if (key === 'format') {
        args._formatExplicit = true;
      }
      i += 1;
    }
  }
  if (args.script && args.manifest) {
    throw new Error('Cannot pass both --script and --manifest. Choose one input source.');
  }
  if ((args.script || args.manifest) && args.project) {
    throw new Error('Cannot combine --script or --manifest with --project revision mode.');
  }
  if ((args.script || args.manifest) && args.singleAgent) {
    throw new Error('--script and --manifest require the multi-agent studio pipeline (cannot be combined with --single-agent).');
  }
  if (!args.topic && !args.script && !args.manifest && !args.project) {
    throw new Error(
      [
        'Usage:',
        '  New video (topic):    run_local_pipeline.mjs --topic "<topic>" [--slug <slug>] [--style <style>] [--format 16:9|9:16|1:1] [--config <path>] [--skip-polish] [--stills-only] [--single-agent] [--verbose|--quiet] [--dry-run]',
        '  New video (script):   run_local_pipeline.mjs --script <file> [--topic "<title>"] [--slug <slug>] [--style <style>] [--format 16:9|9:16|1:1] [--config <path>] [--skip-polish] [--stills-only] [--verbose|--quiet] [--dry-run]',
        '  New video (manifest): run_local_pipeline.mjs --manifest <file> [--slug <slug>] [--style <style>] [--format 16:9|9:16|1:1] [--regenerate-audio] [--config <path>] [--skip-polish] [--stills-only] [--verbose|--quiet] [--dry-run]',
        '  Revise video:         run_local_pipeline.mjs --project videos/<slug> --feedback "<changes>" [--config <path>] [--skip-polish] [--stills-only] [--verbose|--quiet] [--dry-run]',
      ].join('\n'),
    );
  }
  return args;
}

function logStage(verbose, banner) {
  if (verbose) {
    process.stderr.write(`\n[Pipeline] ${banner}\n`);
  }
}

function truncatePreview(text, maxChars = 500) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (!clean) {
    return null;
  }
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars)}…`;
}

function buildConversationEntry({
  stage,
  promptSummary,
  reasoning,
  reasoningChars,
  decision,
  issues,
  filesObj,
}) {
  return {
    stage,
    promptSummary: promptSummary || null,
    reasoningChars: reasoningChars || 0,
    reasoningPreview: truncatePreview(reasoning, 500),
    decision: decision || null,
    issues: Array.isArray(issues) ? issues.slice(0, 8) : [],
    filesTouched:
      filesObj && typeof filesObj === 'object' ? Object.keys(filesObj) : [],
  };
}

function runCommand(cmd, cmdArgs, cwd) {
  try {
    const stdout = execFileSync(cmd, cmdArgs, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout: stdout || '', stderr: '' };
  } catch (err) {
    return {
      ok: false,
      stdout: err.stdout ? String(err.stdout) : '',
      stderr: err.stderr ? String(err.stderr) : String(err.message || ''),
      status: err.status ?? 1,
    };
  }
}

function walkCodeFiles(dirPath, rootDir, outMap) {
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (SKIP_WALK_DIRS.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkCodeFiles(fullPath, rootDir, outMap);
    } else if (entry.isFile() && CODE_FILE_EXTS.has(path.extname(entry.name))) {
      const rel = path.relative(rootDir, fullPath).split(path.sep).join('/');
      outMap[rel] = fs.readFileSync(fullPath, 'utf-8');
    }
  }
}

function readCodeFiles(projectDir) {
  const files = {};
  if (fs.existsSync(projectDir)) {
    walkCodeFiles(projectDir, projectDir, files);
  }
  return files;
}

function writeUpdatedFiles(projectDir, filesObj) {
  const entries = Array.isArray(filesObj)
    ? filesObj
        .filter((item) => item && typeof item === 'object')
        .map((item) => [
          item.path || item.file || item.filename || item.name,
          item.content || item.code || item.source,
        ])
    : Object.entries(filesObj || {});

  const written = [];
  for (const [relPath, content] of entries) {
    if (typeof relPath !== 'string' || typeof content !== 'string') {
      continue;
    }
    const targetPath = resolveSafePath(projectDir, relPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content, 'utf-8');
    written.push(targetPath);
  }
  return written;
}

function snapshotFiles(projectDir) {
  const snap = { ...readCodeFiles(projectDir) };
  for (const metaFile of ['manifest.json', 'storyboard.json']) {
    const metaPath = path.join(projectDir, metaFile);
    if (fs.existsSync(metaPath)) {
      snap[metaFile] = fs.readFileSync(metaPath, 'utf-8');
    }
  }
  return snap;
}

function restoreSnapshot(projectDir, snap) {
  const currentCode = readCodeFiles(projectDir);
  for (const relPath of Object.keys(currentCode)) {
    if (!(relPath in snap)) {
      fs.rmSync(resolveSafePath(projectDir, relPath), { force: true });
    }
  }
  for (const [relPath, content] of Object.entries(snap)) {
    const targetPath = resolveSafePath(projectDir, relPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content, 'utf-8');
  }
}

function buildFilesContext(codeFiles) {
  return Object.entries(codeFiles)
    .map(([name, src]) => `### ${name}\n\`\`\`tsx\n${src}\n\`\`\``)
    .join('\n\n');
}

async function runTypecheckWithLocalSelfHeal({
  repoRoot,
  renderScript,
  projectDir,
  cfg,
  kitApiDoc,
  verbose,
  transcriptPath,
  conversationLog,
}) {
  let attempts = 0;
  let llmCalls = 0;
  let reasoningChars = 0;

  while (true) {
    const check = runCommand('node', [renderScript, '--project', projectDir, '--typecheck-only'], repoRoot);
    if (check.ok) {
      logStage(verbose, 'TypeScript check passed.');
      return { ok: true, attempts, llmCalls, reasoningChars };
    }

    const detail = `${check.stdout}\n${check.stderr}`.trim();
    if (!cfg.enableLocalSelfHeal || attempts >= cfg.maxFixAttempts) {
      return { ok: false, attempts, llmCalls, reasoningChars, error: detail };
    }

    attempts += 1;
    logStage(verbose, `TypeScript error detected; starting local self-heal attempt ${attempts}/${cfg.maxFixAttempts}...`);
    const codeFiles = readCodeFiles(projectDir);
    const errorOutput = detail.slice(0, 6000);
    const thinking = false;
    const promptSummary = `Fix tsc errors (attempt ${attempts}/${cfg.maxFixAttempts}): ${truncatePreview(errorOutput, 180)}`;

    const { parsed, reasoning, reasoningChars: rc } = await callLocalModel({
      cfg,
      label: `TypeScript Self-Heal #${attempts}`,
      promptSummary,
      messages: [
        {
          role: 'system',
          content: [
            'You are fixing TypeScript errors in a Remotion + Three.js explainer video project.',
            'Follow the exact `@kit` signatures below and preserve all animation logic.',
            '',
            kitApiDoc,
            '',
            'Return ONLY valid JSON preserving exact relative paths in `"files"` (e.g. `{"files": {"World.tsx": "...", "scenes/Scene1.tsx": "..."}}`). Never return `"files"` as an array.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            '## TypeScript Errors (`npx tsc --noEmit`)',
            errorOutput,
            '',
            '## Current Project Files',
            buildFilesContext(codeFiles),
            '',
            'Return complete corrected file contents for every modified file in `"files"`.',
          ].join('\n'),
        },
      ],
      jsonMode: true,
      thinking,
      temperature: 0.15,
      maxTokens: 8192,
      verbose,
      transcriptPath,
    });
    llmCalls += 1;
    reasoningChars += rc || 0;

    if (!parsed?.files || typeof parsed.files !== 'object') {
      throw new Error('Local model failed to return corrected "files" for TypeScript errors.');
    }
    const written = writeUpdatedFiles(projectDir, parsed.files);
    if (written.length === 0) {
      throw new Error('Local model returned "files" with zero writable string entries for TypeScript errors.');
    }

    conversationLog.push(
      buildConversationEntry({
        stage: `tsc-self-heal-${attempts}`,
        promptSummary,
        reasoning,
        reasoningChars: rc,
        decision: 'patched-typescript',
        filesObj: parsed.files,
      }),
    );
  }
}

async function runStillsWithLocalSelfHeal({
  repoRoot,
  renderScript,
  projectDir,
  cfg,
  kitApiDoc,
  verbose,
  transcriptPath,
  conversationLog,
}) {
  let attempts = 0;
  let llmCalls = 0;
  let reasoningChars = 0;

  while (true) {
    const res = runCommand(
      'node',
      [renderScript, '--project', projectDir, '--stills-only', '--skip-typecheck'],
      repoRoot,
    );
    if (res.ok) {
      return {
        ok: true,
        stillsData: JSON.parse(res.stdout),
        attempts,
        llmCalls,
        reasoningChars,
      };
    }

    const detail = `${res.stdout}\n${res.stderr}`.trim();
    if (!cfg.enableLocalSelfHeal || attempts >= cfg.maxFixAttempts) {
      return { ok: false, error: detail, attempts, llmCalls, reasoningChars };
    }

    attempts += 1;
    logStage(
      verbose,
      `Runtime render error detected; starting local runtime self-heal attempt ${attempts}/${cfg.maxFixAttempts}...`,
    );
    const codeFiles = readCodeFiles(projectDir);
    const errorOutput = detail.slice(0, 6000);
    const r3fHint = /is not part of the THREE namespace/i.test(errorOutput)
      ? 'CRITICAL R3F HINT: An HTML element (e.g. <span>, <div>) or <KineticLabel> was rendered inside <WorldCanvas> Three.js children or inside a scenes/Scene*.tsx <group>. Move ALL HTML elements and <KineticLabel> strictly into <WorldCanvas overlay={...}> in World.tsx, and keep every scenes/Scene*.tsx component strictly Three.js meshes/groups!'
      : '';
    const promptSummary = `Fix runtime render error (attempt ${attempts}/${cfg.maxFixAttempts}): ${truncatePreview(errorOutput, 180)}`;

    const { parsed, reasoning, reasoningChars: rc } = await callLocalModel({
      cfg,
      label: `Runtime Render Self-Heal #${attempts}`,
      promptSummary,
      messages: [
        {
          role: 'system',
          content: [
            'You are fixing a Remotion / React Three Fiber runtime render error in an explainer video project.',
            'Follow `@kit` strictly: `<WorldCanvas overlay={...}>` is the ONLY place for `<KineticLabel>` or HTML tags (`<div>`, `<span>`, `<p>`). `scenes/Scene*.tsx` must ONLY return Three.js `<group>`/`<mesh>` nodes.',
            '',
            kitApiDoc,
            '',
            'Return ONLY valid JSON preserving exact relative paths in `"files"` (e.g. `{"files": {"World.tsx": "...", "scenes/Scene1.tsx": "..."}}`). Never return `"files"` as an array.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            '## Remotion / R3F Runtime Error',
            errorOutput,
            r3fHint ? `\n${r3fHint}` : '',
            '',
            '## Current Project Files',
            buildFilesContext(codeFiles),
            '',
            'Return complete corrected file contents for every modified file in `"files"`.',
          ].join('\n'),
        },
      ],
      jsonMode: true,
      thinking: false,
      temperature: 0.15,
      maxTokens: 8192,
      verbose,
      transcriptPath,
    });
    llmCalls += 1;
    reasoningChars += rc || 0;

    if (!parsed?.files || typeof parsed.files !== 'object') {
      throw new Error('Local model failed to return corrected "files" for runtime render error.');
    }
    const written = writeUpdatedFiles(projectDir, parsed.files);
    if (written.length === 0) {
      throw new Error('Local model returned "files" with zero writable string entries for runtime render error.');
    }

    conversationLog.push(
      buildConversationEntry({
        stage: `runtime-self-heal-${attempts}`,
        promptSummary,
        reasoning,
        reasoningChars: rc,
        decision: 'patched-runtime-error',
        filesObj: parsed.files,
      }),
    );

    const tcCheck = await runTypecheckWithLocalSelfHeal({
      repoRoot,
      renderScript,
      projectDir,
      cfg,
      kitApiDoc,
      verbose,
      transcriptPath,
      conversationLog,
    });
    llmCalls += tcCheck.llmCalls;
    reasoningChars += tcCheck.reasoningChars;
    if (!tcCheck.ok) {
      return { ok: false, error: tcCheck.error, attempts, llmCalls, reasoningChars };
    }
  }
}

async function reviseProject({
  projectDir,
  feedback,
  cfg,
  kitApiDoc,
  verbose,
  transcriptPath,
  conversationLog,
}) {
  const manifestPath = path.join(projectDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json in ${projectDir}`);
  }
  const beforeManifestRaw = fs.readFileSync(manifestPath, 'utf-8');
  const codeFiles = readCodeFiles(projectDir);
  const thinking = Boolean(cfg.enableThinking);
  const promptSummary = `Apply user feedback: ${truncatePreview(feedback, 220)}`;

  const { parsed, reasoning, reasoningChars } = await callLocalModel({
    cfg,
    label: 'Revise Project From Feedback',
    promptSummary,
    messages: [
      {
        role: 'system',
        content: [
          'You are revising an existing Remotion + Three.js explainer video project based on user feedback.',
          '',
          kitApiDoc,
          '',
          'Return ONLY valid JSON:',
          '{ "manifest": { ...optional updated manifest object... }, "files": { "<relative path e.g. World.tsx or scenes/Scene1.tsx>": "<complete updated file>", ... } }',
          'Omit "manifest" unless narration/beats/theme changes are needed.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `Requested changes:\n${feedback}`,
          '',
          '## Current manifest.json',
          beforeManifestRaw,
          '',
          '## Current Project Files',
          buildFilesContext(codeFiles),
        ].join('\n'),
      },
    ],
    jsonMode: true,
    thinking,
    temperature: 0.25,
    maxTokens: thinking ? 16384 : 8192,
    verbose,
    transcriptPath,
  });

  let manifestChanged = false;
  if (parsed?.manifest && typeof parsed.manifest === 'object') {
    const nextManifestRaw = JSON.stringify(parsed.manifest, null, 2) + '\n';
    if (nextManifestRaw !== beforeManifestRaw) {
      fs.writeFileSync(manifestPath, nextManifestRaw, 'utf-8');
      manifestChanged = true;
    }
  }
  if (parsed?.files && typeof parsed.files === 'object') {
    writeUpdatedFiles(projectDir, parsed.files);
  }

  conversationLog.push(
    buildConversationEntry({
      stage: 'revise',
      promptSummary,
      reasoning,
      reasoningChars,
      decision: manifestChanged ? 'updated-code-and-manifest' : 'updated-code',
      filesObj: parsed?.files,
    }),
  );

  return { manifestChanged, reasoningChars: reasoningChars || 0 };
}

function collectVisionStills(stills) {
  if (!Array.isArray(stills) || stills.length === 0) {
    return [];
  }
  const existing = stills.filter((p) => fs.existsSync(p));
  const sceneStills = existing
    .filter((p) => path.basename(p).startsWith('scene-'))
    .slice(0, 6);
  const transitionStills = existing
    .filter((p) => path.basename(p).startsWith('transition-'))
    .slice(0, 4);
  return [...sceneStills, ...transitionStills];
}

async function runSingleAgentQaPolishPass({
  projectDir,
  cfg,
  kitApiDoc,
  stills,
  iteration,
  verbose,
  transcriptPath,
}) {
  const manifestRaw = fs.readFileSync(path.join(projectDir, 'manifest.json'), 'utf-8');
  const codeFiles = readCodeFiles(projectDir);

  const qaChecklist = [
    `Visual QA & Polish Pass #${iteration}: inspect every still and code block critically.`,
    'Reason through each check carefully:',
    '1. Framing & Composition: Is the main subject clearly centered/balanced without clipping out of frame or colliding with nearby props?',
    '2. Surface Details: Are surface details (chocolate chips, seeds, windows, rivets, panels, buttons) visibly sitting on/above the outer surface (`r >= radius * 0.96`) instead of buried inside?',
    '3. Prop Clearance & Orientation: Are foreground and background props clearly separated in X/Z with zero mesh intersections, and are open containers/bowls upright?',
    '4. Reveal Staging & Contrast: Is the final reveal beat grounded (plate, pedestal, shadow base) with strong lighting/contrast against the background and zero label/caption collisions?',
    '5. Transition Continuity: Do transition stills show continuous world motion rather than empty/abrupt cuts?',
    '',
    'Return ONLY a valid JSON object:',
    '{',
    '  "approved": boolean,',
    '  "needsChanges": boolean,',
    '  "summary": "concise assessment of what looks good and what was fixed",',
    '  "issues": ["specific issue spotted, if any"],',
    '  "files": { "World.tsx": "<complete updated file ONLY when needsChanges is true>" }',
    '}',
  ].join('\n');

  const textPrompt = [
    qaChecklist,
    '',
    '## manifest.json',
    manifestRaw,
    '',
    '## Current Code',
    buildFilesContext(codeFiles),
  ].join('\n');

  const systemMsg = {
    role: 'system',
    content: [
      'You are a senior Three.js / Remotion motion graphics art director performing rigorous visual QA.',
      'When images are attached, examine each still closely before deciding whether changes are needed.',
      'Only modify files when a concrete visual, geometry, framing, shading, clipping, or staging improvement is genuinely needed.',
      '',
      kitApiDoc,
    ].join('\n'),
  };

  const attachedStills = cfg.enableVision ? collectVisionStills(stills) : [];
  const attachedNames = attachedStills.map((p) => path.basename(p));
  let visionUsed = false;
  let visionThinkingUsed = false;
  let visionFallback = false;
  let promptSummary = `Visual QA Pass #${iteration} (text-only code inspection)`;
  let resp;

  if (attachedStills.length > 0) {
    const stillListNote = attachedNames.join(', ');
    promptSummary = `Visual QA Pass #${iteration} with ${attachedNames.length} still(s)`;
    const contentParts = [
      {
        type: 'text',
        text: `Attached rendered QA stills in order: ${stillListNote}\n\n${textPrompt}`,
      },
    ];
    for (const stillPath of attachedStills) {
      const b64 = fs.readFileSync(stillPath).toString('base64');
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${b64}` },
      });
    }
    const vThinking = Boolean(cfg.enableVisionThinking);
    try {
      resp = await callLocalModel({
        cfg,
        label: `Vision QA Polish #${iteration}`,
        promptSummary,
        attachedFiles: attachedNames,
        messages: [systemMsg, { role: 'user', content: contentParts }],
        jsonMode: true,
        thinking: vThinking,
        temperature: 0.2,
        maxTokens: vThinking ? 16384 : 10240,
        verbose,
        transcriptPath,
      });
      visionUsed = true;
      visionThinkingUsed = vThinking;
    } catch (err) {
      if (err.status === 400 || err.status === 422) {
        visionFallback = true;
        const cThinking = Boolean(cfg.enableThinking);
        promptSummary = `Code QA Pass #${iteration} (fallback after server rejected vision input)`;
        resp = await callLocalModel({
          cfg,
          label: `Code QA Polish Fallback #${iteration}`,
          promptSummary,
          messages: [systemMsg, { role: 'user', content: textPrompt }],
          jsonMode: true,
          thinking: cThinking,
          temperature: 0.2,
          maxTokens: cThinking ? 16384 : 8192,
          verbose,
          transcriptPath,
        });
      } else {
        throw err;
      }
    }
  } else {
    const cThinking = Boolean(cfg.enableThinking);
    resp = await callLocalModel({
      cfg,
      label: `Code QA Polish #${iteration}`,
      promptSummary,
      messages: [systemMsg, { role: 'user', content: textPrompt }],
      jsonMode: true,
      thinking: cThinking,
      temperature: 0.2,
      maxTokens: cThinking ? 16384 : 8192,
      verbose,
      transcriptPath,
    });
  }

  return {
    parsed: resp.parsed,
    reasoning: resp.reasoning || '',
    reasoningChars: resp.reasoningChars || 0,
    promptSummary,
    visionUsed,
    visionThinkingUsed,
    visionFallback,
  };
}

function getPlannedPolishStage(cfg, skipPolish, isMultiAgent) {
  if (!cfg.enablePolishPass || skipPolish || cfg.maxPolishAttempts <= 0) {
    return 'polish-skipped';
  }
  const base = isMultiAgent ? 'director-vision-qa-review' : 'local-vision-qa-polish';
  if (cfg.enableVision) {
    return cfg.enableVisionThinking ? `${base} (thinking enabled)` : `${base} (thinking disabled)`;
  }
  return cfg.enableThinking
    ? `${isMultiAgent ? 'director-code-qa-review' : 'local-code-qa-polish'} (thinking enabled)`
    : `${isMultiAgent ? 'director-code-qa-review' : 'local-code-qa-polish'}`;
}

function initTranscriptFile(transcriptPath, { mode, multiAgent, topic, feedback, model }) {
  fs.mkdirSync(path.dirname(transcriptPath), { recursive: true });
  const header = [
    `# Local Model Conversation Log (${new Date().toISOString()})`,
    `- **Mode**: \`${mode}\`${multiAgent ? ' (Director + Animator Swarm + Editor)' : ' (Single-Agent)'}`,
    topic ? `- **Topic**: ${topic}` : null,
    feedback ? `- **User Feedback**: ${feedback}` : null,
    `- **Local Model**: \`${model}\``,
    '',
    '---',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
  fs.writeFileSync(transcriptPath, header, 'utf-8');
}

function listSceneFiles(outDir) {
  const scenesDir = path.join(outDir, 'scenes');
  if (!fs.existsSync(scenesDir)) {
    return [];
  }
  return fs
    .readdirSync(scenesDir)
    .filter((f) => /^Scene\d+\.tsx$/.test(f))
    .sort((a, b) => Number.parseInt(a.slice(5), 10) - Number.parseInt(b.slice(5), 10))
    .map((f) => path.join(scenesDir, f));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg = loadModelConfig({ configPath: args.config });
  const verbose = args.quiet ? false : (args.verbose || Boolean(cfg.verboseLogs));
  const useMultiAgentSwarm = Boolean(cfg.enableMultiAgentSwarm) && !args.singleAgent;

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const skillDir = path.resolve(scriptDir, '..');
  const repoRoot = path.resolve(skillDir, '..', '..');
  const renderScript = path.join(scriptDir, 'render_video.mjs');
  const narrationScript = path.join(scriptDir, 'generate_narration.py');
  const kitApiDoc = fs.readFileSync(path.join(skillDir, 'references', 'kit-api.md'), 'utf-8');
  const stylesDoc = fs.readFileSync(path.join(skillDir, 'references', 'styles.md'), 'utf-8');

  const isRevision = Boolean(args.project);
  const inputMode = isRevision
    ? 'revise'
    : args.manifest
      ? 'manifest'
      : args.script
        ? 'script'
        : 'topic';

  if ((inputMode === 'manifest' || inputMode === 'script') && !useMultiAgentSwarm) {
    throw new Error('--script and --manifest require enableMultiAgentSwarm=true (multi-agent studio pipeline).');
  }

  let lockedManifestPath = null;
  let lockedManifestInput = null;
  let siblingNarrationWav = null;
  let siblingCaptionsJson = null;
  let siblingSfxWav = null;
  let reuseSiblingAudio = false;
  let scriptPath = null;
  let scriptText = null;

  if (inputMode === 'manifest') {
    lockedManifestPath = path.resolve(args.manifest);
    if (!fs.existsSync(lockedManifestPath)) {
      throw new Error(`Manifest file not found: ${lockedManifestPath}`);
    }
    try {
      lockedManifestInput = JSON.parse(fs.readFileSync(lockedManifestPath, 'utf-8'));
    } catch (err) {
      throw new Error(`Failed to parse manifest JSON at ${lockedManifestPath}: ${err.message}`);
    }
    if (
      !lockedManifestInput ||
      typeof lockedManifestInput !== 'object' ||
      !Array.isArray(lockedManifestInput.scenes) ||
      lockedManifestInput.scenes.length === 0 ||
      lockedManifestInput.scenes.some((s) => !s || typeof s.narration !== 'string' || !s.narration.trim())
    ) {
      throw new Error(
        `Invalid manifest at ${lockedManifestPath}: expected a non-empty "scenes" array with string "narration" per scene.`,
      );
    }
    if (!args._styleExplicit && lockedManifestInput.style) {
      args.style = lockedManifestInput.style;
    }
    if (!args._formatExplicit && lockedManifestInput.format) {
      args.format = lockedManifestInput.format;
    }
    const sourceDir = path.dirname(lockedManifestPath);
    siblingNarrationWav = path.join(sourceDir, 'narration.wav');
    siblingCaptionsJson = path.join(sourceDir, 'captions.json');
    siblingSfxWav = path.join(sourceDir, 'sfx.wav');
    reuseSiblingAudio =
      !args.regenerateAudio &&
      fs.existsSync(siblingNarrationWav) &&
      fs.existsSync(siblingCaptionsJson);
  } else if (inputMode === 'script') {
    scriptPath = path.resolve(args.script);
    if (!fs.existsSync(scriptPath)) {
      throw new Error(`Script file not found: ${scriptPath}`);
    }
    scriptText = fs.readFileSync(scriptPath, 'utf-8').trim();
    if (!scriptText) {
      throw new Error(`Script file is empty: ${scriptPath}`);
    }
  }

  const resolvedSlug =
    args.slug ||
    slugify(
      args.topic ||
        lockedManifestInput?.title ||
        lockedManifestInput?.topic ||
        (args.script ? path.basename(args.script, path.extname(args.script)) : null) ||
        (args.manifest ? path.basename(path.dirname(path.resolve(args.manifest))) : null) ||
        path.basename(args.project || 'explainer'),
    );
  const outDir = path.resolve(args.project || path.join(repoRoot, 'videos', resolvedSlug));
  const transcriptPath = path.join(outDir, 'local-conversation.md');
  const storyboardPath = path.join(outDir, 'storyboard.json');

  const useWriterAlignment =
    inputMode === 'topic' &&
    useMultiAgentSwarm &&
    Boolean(cfg.enableWriterAgent) &&
    Number(cfg.maxWriterDirectorRounds ?? 1) >= 1;

  const frontEndCreateStages =
    inputMode === 'manifest'
      ? [
          'load-locked-manifest',
          'director-storyboard-from-locked-manifest',
          reuseSiblingAudio ? 'reuse-sibling-narration-and-captions' : 'generate-local-narration-and-sfx',
        ]
      : inputMode === 'script'
        ? [
            'writer-segment-verbatim-script',
            'director-storyboard-from-locked-manifest',
            'generate-local-narration-and-sfx',
          ]
        : [
            ...(useWriterAlignment
              ? ['writer-draft', 'director-align-storyboard', 'writer-final-lock']
              : ['director-plan']),
            'generate-local-narration-and-sfx',
          ];

  const plannedCreateStages = useMultiAgentSwarm
    ? [
        ...frontEndCreateStages,
        'deterministic-scaffold',
        'early-editor-props-and-world',
        cfg.enableLocalSelfHeal ? 'early-typecheck-with-local-self-heal' : 'early-typecheck-strict',
        `animator-swarm (concurrency=${cfg.animatorConcurrency})`,
        'editor-final-stitch',
        cfg.enableLocalSelfHeal ? 'typecheck-with-local-self-heal' : 'typecheck-strict',
        'render-qa-stills',
        getPlannedPolishStage(cfg, args.skipPolish, true),
        args.stillsOnly ? 'skip-final-mp4' : 'render-final-mp4',
      ]
    : [
        'generate-with-local-llm',
        cfg.enableLocalSelfHeal ? 'typecheck-with-local-self-heal' : 'typecheck-strict',
        'generate-local-narration-and-sfx',
        'render-qa-stills',
        getPlannedPolishStage(cfg, args.skipPolish, false),
        args.stillsOnly ? 'skip-final-mp4' : 'render-final-mp4',
      ];

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          mode: isRevision ? 'revise' : 'create',
          inputMode,
          scriptPath,
          lockedManifestPath,
          reuseSiblingAudio,
          executionMode: cfg.executionMode,
          outDir,
          transcriptPath,
          storyboardPath: useMultiAgentSwarm ? storyboardPath : null,
          style: args.style,
          format: args.format,
          feedback: args.feedback || null,
          config: {
            configPath: cfg.configPath,
            configExists: cfg.configExists,
            configured: cfg.configured,
            executionMode: cfg.executionMode,
            provider: cfg.provider,
            baseUrl: cfg.baseUrl || null,
            model: cfg.model || null,
            apiKey: maskApiKey(cfg.apiKey),
            enableWriterAgent: Boolean(cfg.enableWriterAgent),
            maxWriterDirectorRounds: cfg.maxWriterDirectorRounds,
            enableMultiAgentSwarm: useMultiAgentSwarm,
            animatorConcurrency: cfg.animatorConcurrency,
            reasoningBudgetTokens: cfg.reasoningBudgetTokens,
            enableVision: cfg.enableVision,
            enableThinking: cfg.enableThinking,
            enableVisionThinking: cfg.enableVisionThinking,
            enableLocalSelfHeal: cfg.enableLocalSelfHeal,
            enablePolishPass: cfg.enablePolishPass && !args.skipPolish,
            verboseLogs: verbose,
            maxFixAttempts: cfg.maxFixAttempts,
            maxPolishAttempts: cfg.maxPolishAttempts,
          },
          plannedStages: isRevision
            ? [
                args.feedback ? 'revise-with-local-llm' : 'use-existing-project',
                cfg.enableLocalSelfHeal ? 'typecheck-with-local-self-heal' : 'typecheck-strict',
                'generate-local-narration-and-sfx',
                'render-qa-stills',
                getPlannedPolishStage(cfg, args.skipPolish, useMultiAgentSwarm),
                args.stillsOnly ? 'skip-final-mp4' : 'render-final-mp4',
              ]
            : plannedCreateStages,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (cfg.executionMode !== 'local-autonomous') {
    console.error(
      JSON.stringify(
        {
          error: 'Local OpenAI-API-compatible model is not configured.',
          executionMode: cfg.executionMode,
          configPath: cfg.configPath,
          configExists: cfg.configExists,
          actionRequired: `Open ${cfg.configPath} and set "baseUrl", "model", and "apiKey" (or use Harness Mode if you prefer Gemini/Claude/Codex).`,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  initTranscriptFile(transcriptPath, {
    mode: isRevision ? 'revise' : 'create',
    multiAgent: useMultiAgentSwarm,
    topic: args.topic || null,
    feedback: args.feedback || null,
    model: cfg.model,
  });

  const conversationLog = [];
  let localLlmCalls = 0;
  let tsFixAttempts = 0;
  let reasoningChars = 0;
  let polishApplied = false;
  let polishIterations = 0;
  let directorReviews = 0;
  let animatorRuns = 0;
  let editorRuns = 0;
  let visionUsed = false;
  let visionThinkingUsed = false;
  let visionFallback = false;
  let polishSummary = null;

  const manifestPath = path.join(outDir, 'manifest.json');
  const narrationWav = path.join(outDir, 'narration.wav');
  const captionsJson = path.join(outDir, 'captions.json');

  let manifest;
  let storyboard = null;
  let captions = null;
  let isMultiSceneProject = false;

  if (!isRevision && useMultiAgentSwarm) {
    // MULTI-AGENT CREATE WORKFLOW: Writer <-> Director (or Script/Manifest Lock) -> Narration -> Animator Swarm -> Editor -> TSC -> Stills -> Director Review
    isMultiSceneProject = true;
    fs.mkdirSync(outDir, { recursive: true });
    const draftPath = path.join(outDir, 'script-draft.json');

    if (inputMode === 'manifest') {
      logStage(
        verbose,
        `Stage 1a: Loaded locked manifest (${lockedManifestInput.scenes.length} beats) from ${lockedManifestPath}...`,
      );
      manifest = {
        ...lockedManifestInput,
        style: args.style,
        format: args.format,
      };
      conversationLog.push(
        buildConversationEntry({
          stage: 'load-locked-manifest',
          promptSummary: `Loaded locked manifest from ${lockedManifestPath} (${manifest.scenes.length} beats)`,
          reasoning: '',
          reasoningChars: 0,
          decision: `loaded-${manifest.scenes.length}-locked-beats`,
          filesObj: { 'manifest.json': true },
        }),
      );

      logStage(verbose, `Stage 1b: Director Agent designing storyboard from locked manifest with ${cfg.model}...`);
      const plan = await runDirectorPlan({
        topic: args.topic || manifest.topic || manifest.title || resolvedSlug,
        style: args.style,
        format: args.format,
        lockedManifest: manifest,
        cfg,
        kitApiDoc,
        stylesDoc,
        verbose,
        transcriptPath,
        conversationLog,
      });
      localLlmCalls += 1;
      reasoningChars += plan.reasoningChars;
      storyboard = plan.storyboard;
    } else if (inputMode === 'script') {
      logStage(verbose, `Stage 1a: Writer Agent segmenting user script verbatim with ${cfg.model}...`);
      const segRes = await runWriterSegmentScript({
        scriptText,
        topic: args.topic || path.basename(scriptPath, path.extname(scriptPath)),
        style: args.style,
        format: args.format,
        cfg,
        stylesDoc,
        verbose,
        transcriptPath,
        conversationLog,
      });
      localLlmCalls += 1;
      reasoningChars += segRes.reasoningChars;
      manifest = segRes.manifest;

      logStage(verbose, `Stage 1b: Director Agent designing storyboard from segmented verbatim manifest with ${cfg.model}...`);
      const plan = await runDirectorPlan({
        topic: args.topic || manifest.topic || manifest.title || resolvedSlug,
        style: args.style,
        format: args.format,
        lockedManifest: manifest,
        cfg,
        kitApiDoc,
        stylesDoc,
        verbose,
        transcriptPath,
        conversationLog,
      });
      localLlmCalls += 1;
      reasoningChars += plan.reasoningChars;
      storyboard = plan.storyboard;
    } else if (useWriterAlignment) {
      logStage(verbose, `Stage 1a: Writer Agent drafting script for "${args.topic}" with ${cfg.model}...`);
      const draftRes = await runWriterDraft({
        topic: args.topic,
        style: args.style,
        format: args.format,
        cfg,
        stylesDoc,
        verbose,
        transcriptPath,
        conversationLog,
      });
      localLlmCalls += 1;
      reasoningChars += draftRes.reasoningChars;
      fs.writeFileSync(draftPath, JSON.stringify(draftRes.draftScript, null, 2) + '\n', 'utf-8');

      logStage(verbose, 'Stage 1b: Director Agent reviewing Writer draft & designing storyboard...');
      const plan = await runDirectorPlan({
        topic: args.topic,
        style: args.style,
        format: args.format,
        writerDraft: draftRes.draftScript,
        cfg,
        kitApiDoc,
        stylesDoc,
        verbose,
        transcriptPath,
        conversationLog,
      });
      localLlmCalls += 1;
      reasoningChars += plan.reasoningChars;
      storyboard = plan.storyboard;

      logStage(verbose, 'Stage 1c: Writer Agent locking final script aligned with Director storyboard...');
      const lockRes = await runWriterFinalLock({
        writerDraft: draftRes.draftScript,
        directorManifest: plan.manifest,
        storyboard,
        directorNotesForWriter: plan.directorNotesForWriter,
        cfg,
        verbose,
        transcriptPath,
        conversationLog,
      });
      localLlmCalls += 1;
      reasoningChars += lockRes.reasoningChars;
      manifest = lockRes.manifest;
    } else {
      logStage(verbose, `Stage 1: Director Agent planning manifest & storyboard with ${cfg.model}...`);
      const plan = await runDirectorPlan({
        topic: args.topic,
        style: args.style,
        format: args.format,
        cfg,
        kitApiDoc,
        stylesDoc,
        verbose,
        transcriptPath,
        conversationLog,
      });
      localLlmCalls += 1;
      reasoningChars += plan.reasoningChars;
      manifest = plan.manifest;
      storyboard = plan.storyboard;
    }

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
    fs.writeFileSync(storyboardPath, JSON.stringify(storyboard, null, 2) + '\n', 'utf-8');
    writeSceneTypes(outDir);

    if (reuseSiblingAudio) {
      logStage(verbose, `Stage 2: Reusing sibling narration.wav & captions.json from ${path.dirname(lockedManifestPath)}...`);
      if (path.resolve(siblingNarrationWav) !== path.resolve(narrationWav)) {
        fs.copyFileSync(siblingNarrationWav, narrationWav);
      }
      if (path.resolve(siblingCaptionsJson) !== path.resolve(captionsJson)) {
        fs.copyFileSync(siblingCaptionsJson, captionsJson);
      }
      const destSfxWav = path.join(outDir, 'sfx.wav');
      if (fs.existsSync(siblingSfxWav) && path.resolve(siblingSfxWav) !== path.resolve(destSfxWav)) {
        fs.copyFileSync(siblingSfxWav, destSfxWav);
      }
      captions = JSON.parse(fs.readFileSync(captionsJson, 'utf-8'));
    } else {
      logStage(verbose, 'Stage 2: Generating Kokoro TTS narration, SFX, and word captions for beat timing...');
      const nar = runCommand(
        'uv',
        ['run', narrationScript, '--manifest', manifestPath, '--out-dir', outDir],
        repoRoot,
      );
      if (!nar.ok) {
        throw new Error(`Narration generation failed:\n${nar.stdout}\n${nar.stderr}`);
      }
      captions = JSON.parse(fs.readFileSync(captionsJson, 'utf-8'));
    }

    logStage(verbose, 'Stage 2b: Running deterministic scaffold (index.ts, scenes/types.ts, World.tsx, starter props.tsx, scene stubs)...');
    scaffoldProject({ projectDir: outDir, force: true });

    logStage(verbose, 'Stage 2c: Early Editor authoring shared props.tsx & SharedStage before Animator Swarm...');
    const earlyEdRes = await runEarlyEditorScaffold({
      outDir,
      manifest,
      storyboard,
      captions,
      cfg,
      kitApiDoc,
      verbose,
      transcriptPath,
      conversationLog,
    });
    editorRuns += 1;
    localLlmCalls += 1;
    reasoningChars += earlyEdRes.reasoningChars;

    logStage(verbose, 'Stage 2d: Verifying early World.tsx + props.tsx scaffold compiles cleanly before launching Animators...');
    const earlyTc = await runTypecheckWithLocalSelfHeal({
      repoRoot,
      renderScript,
      projectDir: outDir,
      cfg,
      kitApiDoc,
      verbose,
      transcriptPath,
      conversationLog,
    });
    localLlmCalls += earlyTc.llmCalls;
    tsFixAttempts += earlyTc.attempts;
    reasoningChars += earlyTc.reasoningChars;
    if (!earlyTc.ok) {
      throw new Error(`Early scaffold TypeScript validation failed after ${earlyTc.attempts} local fix attempt(s):\n${earlyTc.error}`);
    }

    logStage(
      verbose,
      `Stage 3: Launching Animator Swarm (${manifest.scenes.length} scene(s), concurrency=${cfg.animatorConcurrency})...`,
    );
    const swarmRes = await runAnimatorSwarm({
      outDir,
      manifest,
      storyboard,
      captions,
      cfg,
      kitApiDoc,
      verbose,
      transcriptPath,
      conversationLog,
    });
    animatorRuns += swarmRes.runs;
    localLlmCalls += swarmRes.runs;
    reasoningChars += swarmRes.reasoningChars;

    logStage(verbose, 'Stage 4: Editor Sub-Agent final-cut polish across camera sweeps, transitions, and audio sync...');
    const editorRes = await runEditorStitch({
      outDir,
      manifest,
      storyboard,
      captions,
      cfg,
      kitApiDoc,
      verbose,
      transcriptPath,
      conversationLog,
    });
    editorRuns += 1;
    localLlmCalls += 1;
    reasoningChars += editorRes.reasoningChars;
  } else {
    // REVISION OR SINGLE-AGENT WORKFLOW
    let manifestNeedsNarration = false;
    if (isRevision) {
      if (args.feedback) {
        logStage(verbose, `Stage 0: Revising ${path.basename(outDir)} with ${cfg.model}...`);
        const rev = await reviseProject({
          projectDir: outDir,
          feedback: args.feedback,
          cfg,
          kitApiDoc,
          verbose,
          transcriptPath,
          conversationLog,
        });
        localLlmCalls += 1;
        reasoningChars += rev.reasoningChars;
        manifestNeedsNarration = rev.manifestChanged;
      } else {
        logStage(verbose, `Stage 0: Reusing existing files in ${path.basename(outDir)}...`);
      }
    } else {
      logStage(verbose, `Stage 0: Generating single-agent project for "${args.topic}" (${args.style}) with ${cfg.model}...`);
      const gen = await generateProject({
        topic: args.topic,
        slug: resolvedSlug,
        style: args.style,
        format: args.format,
        outDir,
        cfg,
        dryRun: false,
        verbose,
        transcriptPath,
      });
      localLlmCalls += 1;
      reasoningChars += gen.reasoningChars || 0;
      manifestNeedsNarration = true;
      conversationLog.push(
        buildConversationEntry({
          stage: 'generate',
          promptSummary: `Topic="${args.topic}" | style=${args.style} | format=${args.format}`,
          reasoning: gen.reasoning,
          reasoningChars: gen.reasoningChars,
          decision: 'generated-project',
          filesObj: { 'manifest.json': true, 'World.tsx': true, 'index.ts': true },
        }),
      );
    }

    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    if (fs.existsSync(storyboardPath)) {
      storyboard = JSON.parse(fs.readFileSync(storyboardPath, 'utf-8'));
      isMultiSceneProject = listSceneFiles(outDir).length > 0;
    }

    if (manifestNeedsNarration || !fs.existsSync(narrationWav) || !fs.existsSync(captionsJson)) {
      logStage(verbose, 'Generating Kokoro TTS narration, SFX, and word captions...');
      const nar = runCommand(
        'uv',
        ['run', narrationScript, '--manifest', manifestPath, '--out-dir', outDir],
        repoRoot,
      );
      if (!nar.ok) {
        throw new Error(`Narration generation failed:\n${nar.stdout}\n${nar.stderr}`);
      }
    } else {
      logStage(verbose, 'Keeping existing narration and captions (manifest unchanged).');
    }
    captions = JSON.parse(fs.readFileSync(captionsJson, 'utf-8'));
  }

  // TypeScript check + optional local self-heal loop
  logStage(verbose, 'Running TypeScript check...');
  const tc1 = await runTypecheckWithLocalSelfHeal({
    repoRoot,
    renderScript,
    projectDir: outDir,
    cfg,
    kitApiDoc,
    verbose,
    transcriptPath,
    conversationLog,
  });
  localLlmCalls += tc1.llmCalls;
  tsFixAttempts += tc1.attempts;
  reasoningChars += tc1.reasoningChars;
  if (!tc1.ok) {
    throw new Error(`TypeScript validation failed after ${tc1.attempts} local fix attempt(s):\n${tc1.error}`);
  }

  // Render 0.5x scene & transition QA stills (with local runtime self-heal)
  logStage(verbose, 'Rendering 0.5x scene & transition QA stills...');
  const stillsHeal = await runStillsWithLocalSelfHeal({
    repoRoot,
    renderScript,
    projectDir: outDir,
    cfg,
    kitApiDoc,
    verbose,
    transcriptPath,
    conversationLog,
  });
  localLlmCalls += stillsHeal.llmCalls;
  tsFixAttempts += stillsHeal.attempts;
  reasoningChars += stillsHeal.reasoningChars;
  if (!stillsHeal.ok) {
    throw new Error(`QA still rendering failed after ${stillsHeal.attempts} local fix attempt(s):\n${stillsHeal.error}`);
  }
  let stillsData = stillsHeal.stillsData;

  // Director Review Loop (for multi-agent projects) OR Single-Agent QA Polish Loop
  if (cfg.enablePolishPass && !args.skipPolish && cfg.maxPolishAttempts > 0) {
    for (let iter = 1; iter <= cfg.maxPolishAttempts; iter += 1) {
      polishIterations = iter;
      const prePolishSnap = snapshotFiles(outDir);
      logStage(
        verbose,
        `QA Review Iteration ${iter}/${cfg.maxPolishAttempts}: ${getPlannedPolishStage(cfg, false, isMultiSceneProject)}...`,
      );
      try {
        if (isMultiSceneProject && storyboard) {
          const review = await runDirectorReview({
            outDir,
            manifest,
            storyboard,
            captions,
            stills: stillsData.stills || [],
            iteration: iter,
            cfg,
            kitApiDoc,
            verbose,
            transcriptPath,
            conversationLog,
          });
          directorReviews += 1;
          localLlmCalls += 1;
          reasoningChars += review.reasoningChars;
          visionUsed = visionUsed || review.visionUsed;
          visionThinkingUsed = visionThinkingUsed || review.visionThinkingUsed;
          visionFallback = visionFallback || review.visionFallback;
          polishSummary = review.summary || polishSummary;

          if (review.approved) {
            logStage(verbose, `Director approved the film after review iteration ${iter}.`);
            break;
          }

          const targetSceneIndices = Object.keys(review.sceneRevisions)
            .map((k) => Number.parseInt(k, 10))
            .filter((n) => Number.isFinite(n) && n >= 1 && n <= manifest.scenes.length);

          if (targetSceneIndices.length > 0) {
            logStage(
              verbose,
              `Director requested Animator revisions for scene(s): ${targetSceneIndices.join(', ')}...`,
            );
            const swarmFix = await runAnimatorSwarm({
              outDir,
              manifest,
              storyboard,
              captions,
              sceneIndices: targetSceneIndices,
              revisionNotesByScene: review.sceneRevisions,
              stills: stillsData.stills || [],
              cfg,
              kitApiDoc,
              verbose,
              transcriptPath,
              conversationLog,
            });
            animatorRuns += swarmFix.runs;
            localLlmCalls += swarmFix.runs;
            reasoningChars += swarmFix.reasoningChars;
          }

          if (review.editorNotes || targetSceneIndices.length > 0) {
            logStage(verbose, 'Editor Sub-Agent re-stitching updated scenes / transitions...');
            const edFix = await runEditorStitch({
              outDir,
              manifest,
              storyboard,
              captions,
              editorNotes:
                review.editorNotes ||
                `Re-verify smooth transitions and audio sync after Animator updates to scene(s) ${targetSceneIndices.join(', ')}.`,
              stills: stillsData.stills || [],
              cfg,
              kitApiDoc,
              verbose,
              transcriptPath,
              conversationLog,
            });
            editorRuns += 1;
            localLlmCalls += 1;
            reasoningChars += edFix.reasoningChars;
          }
        } else {
          const qa = await runSingleAgentQaPolishPass({
            projectDir: outDir,
            cfg,
            kitApiDoc,
            stills: stillsData.stills || [],
            iteration: iter,
            verbose,
            transcriptPath,
          });
          localLlmCalls += 1;
          reasoningChars += qa.reasoningChars;
          visionUsed = visionUsed || qa.visionUsed;
          visionThinkingUsed = visionThinkingUsed || qa.visionThinkingUsed;
          visionFallback = visionFallback || qa.visionFallback;

          const polish = qa.parsed;
          polishSummary = polish?.summary || polishSummary;

          const stopReason =
            !polish?.needsChanges || (polish?.approved && !polish?.files)
              ? 'approved'
              : polish?.files && Object.keys(polish.files).length > 0
                ? 'changes-proposed'
                : 'no-files';

          conversationLog.push(
            buildConversationEntry({
              stage: `qa-polish-${iter}`,
              promptSummary: qa.promptSummary,
              reasoning: qa.reasoning,
              reasoningChars: qa.reasoningChars,
              decision: stopReason,
              issues: polish?.issues,
              filesObj: polish?.files,
            }),
          );

          if (stopReason !== 'changes-proposed') {
            logStage(verbose, `QA polish approved after iteration ${iter}.`);
            break;
          }
          writeUpdatedFiles(outDir, polish.files);
        }

        const tcNext = await runTypecheckWithLocalSelfHeal({
          repoRoot,
          renderScript,
          projectDir: outDir,
          cfg,
          kitApiDoc,
          verbose,
          transcriptPath,
          conversationLog,
        });
        localLlmCalls += tcNext.llmCalls;
        tsFixAttempts += tcNext.attempts;
        reasoningChars += tcNext.reasoningChars;

        if (!tcNext.ok) {
          restoreSnapshot(outDir, prePolishSnap);
          polishSummary = `${polishSummary || 'Polish'} (rolled back iter ${iter} after tsc failure)`;
          logStage(verbose, `QA polish iter ${iter} rolled back (tsc failed).`);
          break;
        }

        logStage(verbose, `Re-rendering 0.5x QA stills after polish iter ${iter}...`);
        const reStills = runCommand(
          'node',
          [renderScript, '--project', outDir, '--stills-only', '--skip-typecheck'],
          repoRoot,
        );
        if (!reStills.ok) {
          restoreSnapshot(outDir, prePolishSnap);
          polishSummary = `${polishSummary || 'Polish'} (rolled back iter ${iter} after still render failure)`;
          logStage(verbose, `QA polish iter ${iter} rolled back (still render failed).`);
          break;
        }

        stillsData = JSON.parse(reStills.stdout);
        polishApplied = true;
      } catch (err) {
        restoreSnapshot(outDir, prePolishSnap);
        const reason = err?.message || String(err);
        polishSummary = polishSummary
          ? `${polishSummary} (polish iter ${iter} skipped: ${reason})`
          : `Polish iter ${iter} skipped: ${reason}`;
        logStage(verbose, `QA polish iter ${iter} skipped (${reason}); keeping last good snapshot.`);
        conversationLog.push(
          buildConversationEntry({
            stage: `${isMultiSceneProject ? 'director-review' : 'qa-polish'}-${iter}`,
            promptSummary: `Visual QA Pass #${iter}`,
            reasoning: '',
            reasoningChars: 0,
            decision: `error-skipped: ${reason}`,
            issues: [],
            filesObj: null,
          }),
        );
        break;
      }
    }
  }

  // Final MP4 render
  let finalData = {
    videoPath: null,
    composition: stillsData.composition,
    format: stillsData.format,
    sfxEnabled: stillsData.sfxEnabled,
    musicEnabled: stillsData.musicEnabled,
  };
  if (!args.stillsOnly) {
    logStage(verbose, 'Rendering final 1080p MP4...');
    const finalRender = runCommand(
      'node',
      [renderScript, '--project', outDir, '--skip-typecheck'],
      repoRoot,
    );
    if (!finalRender.ok) {
      throw new Error(`Final MP4 render failed:\n${finalRender.stdout}\n${finalRender.stderr}`);
    }
    finalData = JSON.parse(finalRender.stdout);
  }

  const finalManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const finalCaptions = JSON.parse(fs.readFileSync(captionsJson, 'utf-8'));

  logStage(verbose, `Done! Transcript saved to ${transcriptPath}`);

  console.log(
    JSON.stringify(
      {
        outDir,
        videoPath: finalData.videoPath,
        transcriptPath,
        storyboardPath: fs.existsSync(storyboardPath) ? storyboardPath : null,
        propsPath: fs.existsSync(path.join(outDir, 'props.tsx')) ? path.join(outDir, 'props.tsx') : null,
        sceneFiles: listSceneFiles(outDir),
        stills: stillsData.stills || [],
        durationSec: finalCaptions.durationSec ?? null,
        style: finalManifest.style || args.style,
        format: finalManifest.format || finalData.format || args.format,
        executionMode: cfg.executionMode,
        model: cfg.model,
        configPath: cfg.configPath,
        enableWriterAgent: Boolean(cfg.enableWriterAgent),
        maxWriterDirectorRounds: cfg.maxWriterDirectorRounds,
        enableMultiAgentSwarm: isMultiSceneProject || useMultiAgentSwarm,
        animatorConcurrency: cfg.animatorConcurrency,
        reasoningBudgetTokens: cfg.reasoningBudgetTokens,
        enableVision: cfg.enableVision,
        enableThinking: cfg.enableThinking,
        enableVisionThinking: cfg.enableVisionThinking,
        enableLocalSelfHeal: cfg.enableLocalSelfHeal,
        enablePolishPass: cfg.enablePolishPass,
        verboseLogs: verbose,
        maxPolishAttempts: cfg.maxPolishAttempts,
        directorReviews,
        animatorRuns,
        editorRuns,
        localLlmCalls,
        tsFixAttempts,
        reasoningChars,
        polishApplied,
        polishIterations,
        visionUsed,
        visionThinkingUsed,
        visionFallback,
        polishSummary,
        conversationLog,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
