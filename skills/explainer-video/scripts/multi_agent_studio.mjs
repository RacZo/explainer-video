#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { callLocalModel, resolveSafePath } from './local_llm.mjs';

const SCENE_TYPES_SOURCE = `import type { BeatTiming, ThemePalette } from '@kit';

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

export function writeSceneTypes(outDir) {
  const scenesDir = path.join(outDir, 'scenes');
  fs.mkdirSync(scenesDir, { recursive: true });
  const typesPath = path.join(scenesDir, 'types.ts');
  fs.writeFileSync(typesPath, SCENE_TYPES_SOURCE, 'utf-8');
  return typesPath;
}

function truncatePreview(text, maxChars = 500) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (!clean) {
    return null;
  }
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars)}…`;
}

function recordTurn(conversationLog, { stage, promptSummary, reasoning, reasoningChars, decision, issues, filesTouched }) {
  if (!Array.isArray(conversationLog)) {
    return;
  }
  conversationLog.push({
    stage,
    promptSummary: promptSummary || null,
    reasoningChars: reasoningChars || 0,
    reasoningPreview: truncatePreview(reasoning, 500),
    decision: decision || null,
    issues: Array.isArray(issues) ? issues.slice(0, 8) : [],
    filesTouched: Array.isArray(filesTouched) ? filesTouched : [],
  });
}

function encodeImageParts(stillPaths) {
  const parts = [];
  for (const p of stillPaths) {
    if (fs.existsSync(p)) {
      const b64 = fs.readFileSync(p).toString('base64');
      parts.push({
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${b64}` },
      });
    }
  }
  return parts;
}

function reasoningBudgetDirective(cfg) {
  const budget = Math.max(256, Number(cfg?.reasoningBudgetTokens ?? 1500));
  const wordLimit = Math.round(budget * 0.65);
  return `Keep internal reasoning crisp and decisive (under ~${wordLimit} words / ${budget} reasoning tokens max) before emitting the final JSON.`;
}

function leanMaxTokens(thinking, cfg, base = 8192) {
  if (!thinking) {
    return base;
  }
  const budget = Math.max(256, Number(cfg?.reasoningBudgetTokens ?? 1500));
  return budget + 6500;
}

async function callWithVisionFallback({
  cfg,
  systemContent,
  textPrompt,
  stillPaths = [],
  thinking = false,
  reasoningBudgetTokens,
  label,
  promptSummary,
  temperature = 0.25,
  maxTokens = 8192,
  verbose = false,
  transcriptPath = null,
}) {
  const validStills = cfg.enableVision
    ? stillPaths.filter((p) => p && fs.existsSync(p))
    : [];
  const attachedNames = validStills.map((p) => path.basename(p));

  if (validStills.length > 0) {
    const contentParts = [
      {
        type: 'text',
        text: `Attached rendered stills in order: ${attachedNames.join(', ')}\n\n${textPrompt}`,
      },
      ...encodeImageParts(validStills),
    ];
    try {
      const res = await callLocalModel({
        cfg,
        label,
        promptSummary,
        attachedFiles: attachedNames,
        messages: [
          { role: 'system', content: systemContent },
          { role: 'user', content: contentParts },
        ],
        jsonMode: true,
        thinking,
        reasoningBudgetTokens,
        temperature,
        maxTokens,
        verbose,
        transcriptPath,
      });
      return { ...res, visionUsed: true, visionFallback: false };
    } catch (err) {
      if (err.status === 400 || err.status === 422) {
        const res = await callLocalModel({
          cfg,
          label: `${label} (text fallback)`,
          promptSummary: `${promptSummary} [text-only fallback]`,
          messages: [
            { role: 'system', content: systemContent },
            { role: 'user', content: textPrompt },
          ],
          jsonMode: true,
          thinking: Boolean(cfg.enableThinking),
          reasoningBudgetTokens,
          temperature,
          maxTokens,
          verbose,
          transcriptPath,
        });
        return { ...res, visionUsed: false, visionFallback: true };
      }
      throw err;
    }
  }

  const res = await callLocalModel({
    cfg,
    label,
    promptSummary,
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: textPrompt },
    ],
    jsonMode: true,
    thinking,
    reasoningBudgetTokens,
    temperature,
    maxTokens,
    verbose,
    transcriptPath,
  });
  return { ...res, visionUsed: false, visionFallback: false };
}

const VALID_THEMES = new Set([
  'kurzgesagt-cosmos',
  'kurzgesagt-daylight',
  'kurzgesagt-sunset',
  'midnight-neon',
  'editorial-warm',
  'blueprint-tech',
  'emerald-studio',
]);

export function normalizeWordsForVerbatimCheck(text) {
  if (typeof text !== 'string') {
    return [];
  }
  const cleaned = text
    .replace(/\r\n?/g, '\n')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]|--/g, ' ')
    .replace(/[*_`~]+/g, '')
    .toLowerCase();

  return cleaned
    .split(/\s+/)
    .map((tok) =>
      tok
        .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
        .replace(/[^a-z0-9'-]/g, '')
        .replace(/^['-]+|['-]+$/g, ''),
    )
    .filter(Boolean);
}

export function verifyVerbatimSegments(sourceText, scenes) {
  const expectedWords = normalizeWordsForVerbatimCheck(sourceText);
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return {
      ok: false,
      expectedCount: expectedWords.length,
      actualCount: 0,
    };
  }
  const hasEmptyScene = scenes.some(
    (s) => !s || typeof s.narration !== 'string' || normalizeWordsForVerbatimCheck(s.narration).length === 0,
  );
  const actualWords = normalizeWordsForVerbatimCheck(
    scenes.map((s) => (s && typeof s.narration === 'string' ? s.narration : '')).join(' '),
  );
  if (hasEmptyScene && expectedWords.length > 0) {
    return {
      ok: false,
      expectedCount: expectedWords.length,
      actualCount: actualWords.length,
    };
  }
  const exactMatch =
    expectedWords.length === actualWords.length &&
    expectedWords.every((w, idx) => w === actualWords[idx]);
  return {
    ok: exactMatch,
    expectedCount: expectedWords.length,
    actualCount: actualWords.length,
  };
}

function cleanSegmentText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function segmentScriptDeterministically(
  sourceText,
  {
    title,
    topic,
    style = 'kurzgesagt-3d',
    format = '16:9',
    theme = 'kurzgesagt-cosmos',
    voice = 'af_heart',
    speed = 1.05,
  } = {},
) {
  const raw = String(sourceText || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) {
    throw new Error('Cannot segment an empty script.');
  }

  const paragraphs = raw
    .split(/\n\s*\n+/)
    .map(cleanSegmentText)
    .filter(Boolean);

  let segments;
  if (paragraphs.length >= 4 && paragraphs.length <= 7) {
    segments = paragraphs;
  } else {
    const cleanAll = cleanSegmentText(raw);
    const sentences = cleanAll
      .split(/(?<=[.!?]["'\u201D\u2019)]*)\s+|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (sentences.length <= 4) {
      segments = sentences.length > 0 ? sentences : [cleanAll];
    } else {
      const sentenceWords = sentences.map((s) => normalizeWordsForVerbatimCheck(s).length || 1);
      const totalWords = sentenceWords.reduce((acc, n) => acc + n, 0);
      const idealCount = Math.max(4, Math.min(6, Math.round(totalWords / 18) || 5));
      const targetCount = Math.min(sentences.length, idealCount);

      segments = [];
      let cursor = 0;
      let remainingWords = totalWords;
      for (let b = 0; b < targetCount; b += 1) {
        const remainingBuckets = targetCount - b;
        if (remainingBuckets === 1) {
          segments.push(sentences.slice(cursor).join(' '));
          break;
        }
        const targetWords = remainingWords / remainingBuckets;
        const chunk = [];
        let chunkWords = 0;
        while (cursor < sentences.length - (remainingBuckets - 1)) {
          const nextSentence = sentences[cursor];
          const nextW = sentenceWords[cursor];
          if (chunk.length > 0 && chunkWords + nextW > targetWords * 1.15 && chunkWords >= targetWords * 0.65) {
            break;
          }
          chunk.push(nextSentence);
          chunkWords += nextW;
          cursor += 1;
          if (chunkWords >= targetWords) {
            break;
          }
        }
        remainingWords -= chunkWords;
        segments.push(chunk.join(' '));
      }
    }
  }

  const safeTheme = VALID_THEMES.has(theme) ? theme : 'kurzgesagt-cosmos';
  const safeSpeed = typeof speed === 'number' && Number.isFinite(speed) ? speed : 1.05;
  const resolvedTitle = title || topic || 'Explainer Video';
  const resolvedTopic = topic || resolvedTitle;

  return {
    title: resolvedTitle,
    topic: resolvedTopic,
    style,
    theme: safeTheme,
    voice: voice || 'af_heart',
    speed: safeSpeed,
    format,
    captions: { enabled: true, style: 'word-highlight' },
    scenes: segments.map((narration, idx) => ({
      id: `scene-${idx + 1}`,
      sfx: idx === 0 ? 'none' : idx % 2 === 1 ? 'whoosh' : 'pop',
      narration,
    })),
  };
}

export async function runWriterSegmentScript({
  scriptText,
  topic,
  style = 'kurzgesagt-3d',
  format = '16:9',
  cfg,
  stylesDoc,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  const thinking = Boolean(cfg.enableThinking);
  const wordCount = normalizeWordsForVerbatimCheck(scriptText).length;
  const promptSummary = `Writer Segment Verbatim Script (${wordCount} words, style=${style}, format=${format})`;

  const systemPrompt = [
    'You are the Writer Agent for a ~30-second 3D motion-graphics explainer video.',
    'The user has provided an EXACT spoken script. Your ONLY job is to segment it cleanly into 4 to 7 visual beats and choose fitting metadata (`title`, `theme`, `voice`, `speed`, scene `id`s, and `sfx`).',
    '',
    '## CRITICAL VERBATIM RULE',
    '- Preserve EVERY SINGLE WORD of the provided script in EXACT order.',
    '- DO NOT add, drop, summarize, paraphrase, fix grammar, expand contractions, or invent hook/outro lines.',
    '- Concatenating all `manifest.scenes[i].narration` strings with spaces MUST reproduce the exact original words verbatim.',
    '- Aim for natural ~15–25 word beats (4–7 beats total, or match existing paragraph breaks when cleanly structured).',
    '',
    '## Visual Styles Reference',
    stylesDoc,
    '',
    'Return ONLY valid JSON with this exact shape:',
    '{',
    '  "manifest": {',
    '    "title": "...",',
    '    "topic": "...",',
    `    "style": "${style}",`,
    '    "theme": "kurzgesagt-cosmos|kurzgesagt-daylight|kurzgesagt-sunset|midnight-neon|editorial-warm|blueprint-tech|emerald-studio",',
    '    "voice": "af_heart",',
    '    "speed": 1.05,',
    `    "format": "${format}",`,
    '    "captions": { "enabled": true, "style": "word-highlight" },',
    '    "scenes": [',
    '      { "id": "short-kebab-id", "sfx": "none|whoosh|pop", "narration": "EXACT verbatim slice of the user script" }',
    '    ]',
    '  }',
    '}',
    reasoningBudgetDirective(cfg),
  ].join('\n');

  const res = await callLocalModel({
    cfg,
    label: 'Writer Agent: Segment Verbatim Script',
    promptSummary,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          topic ? `Title/Topic hint: ${topic}` : null,
          `Visual style: ${style}`,
          `Format: ${format}`,
          '',
          '## User Script (KEEP EVERY WORD VERBATIM)',
          scriptText,
        ]
          .filter((line) => line !== null)
          .join('\n'),
      },
    ],
    jsonMode: true,
    thinking,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    temperature: 0.2,
    maxTokens: leanMaxTokens(thinking, cfg),
    verbose,
    transcriptPath,
  });

  const candidate = res.parsed?.manifest;
  const check = verifyVerbatimSegments(scriptText, candidate?.scenes);
  let manifest;
  let verbatimFallbackUsed = false;

  if (check.ok) {
    manifest = {
      title: candidate.title || topic || 'Explainer Video',
      topic: candidate.topic || topic || candidate.title || 'Explainer Video',
      style,
      theme: VALID_THEMES.has(candidate.theme) ? candidate.theme : 'kurzgesagt-cosmos',
      voice: candidate.voice || 'af_heart',
      speed: typeof candidate.speed === 'number' && Number.isFinite(candidate.speed) ? candidate.speed : 1.05,
      format,
      captions:
        candidate.captions && typeof candidate.captions === 'object'
          ? candidate.captions
          : { enabled: true, style: 'word-highlight' },
      scenes: candidate.scenes.map((s, idx) => ({
        id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `scene-${idx + 1}`,
        sfx: s.sfx === 'whoosh' || s.sfx === 'pop' || s.sfx === 'none' ? s.sfx : idx === 0 ? 'none' : 'whoosh',
        narration: s.narration.trim(),
      })),
    };
  } else {
    verbatimFallbackUsed = true;
    if (verbose) {
      process.stderr.write(
        `\n[Writer Guard] LLM segmentation drifted from verbatim source (expected ${check.expectedCount} words, got ${check.actualCount}); falling back to deterministic sentence splitter.\n`,
      );
    }
    manifest = segmentScriptDeterministically(scriptText, {
      title: candidate?.title || topic,
      topic: topic || candidate?.topic || candidate?.title,
      style,
      format,
      theme: candidate?.theme,
      voice: candidate?.voice,
      speed: candidate?.speed,
    });
  }

  recordTurn(conversationLog, {
    stage: 'writer-segment-verbatim-script',
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: verbatimFallbackUsed
      ? `verbatim-fallback-${manifest.scenes.length}-beats (expected=${check.expectedCount}, actual=${check.actualCount})`
      : `segmented-verbatim-${manifest.scenes.length}-beats`,
    filesTouched: ['manifest.json'],
  });

  return {
    manifest,
    verbatimFallbackUsed,
    reasoningChars: res.reasoningChars || 0,
  };
}

export async function runWriterDraft({
  topic,
  style = 'kurzgesagt-3d',
  format = '16:9',
  cfg,
  stylesDoc,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  const thinking = Boolean(cfg.enableThinking);
  const promptSummary = `Writer Draft for "${topic}" (style=${style}, format=${format})`;

  const systemPrompt = [
    'You are the Writer Agent for a ~30-second 3D motion-graphics explainer video.',
    'Analyze the user prompt deeply and draft a crystal-clear, spoken narration script broken into visual beats for the Director Agent.',
    '',
    '## Visual Styles Reference',
    stylesDoc,
    '',
    '## Writing Guidelines',
    '- Plan 5 to 6 beats by default — or honor the exact scene count if the prompt explicitly specifies one (e.g. "3 main scenes"), keeping total spoken narration around ~55–85 words (~15–25 words per beat).',
    '- Every narration line must suggest clear, concrete 3D visual actions (no abstract fluff, no static slide bullet points).',
    '- Choose the best matching `theme` (`kurzgesagt-cosmos|kurzgesagt-daylight|kurzgesagt-sunset|midnight-neon|editorial-warm|blueprint-tech|emerald-studio`).',
    '',
    'Return ONLY valid JSON with this exact shape:',
    '{',
    '  "draftScript": {',
    '    "title": "...",',
    '    "topic": "...",',
    '    "theme": "...",',
    '    "hookGoal": "1-sentence creative thesis for the Director",',
    '    "scenes": [',
    '      { "index": 1, "id": "...", "sfx": "none|whoosh|pop", "narration": "...", "keyVisualBeat": "Concrete 3D action for Animators" }',
    '    ]',
    '  }',
    '}',
    reasoningBudgetDirective(cfg),
  ].join('\n');

  const res = await callLocalModel({
    cfg,
    label: 'Writer Agent: Draft Script',
    promptSummary,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `Topic & User Request: ${topic}\nVisual style: ${style}\nFormat: ${format}\nDraft the spoken script and visual beat breakdown.`,
      },
    ],
    jsonMode: true,
    thinking,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    temperature: 0.4,
    maxTokens: leanMaxTokens(thinking, cfg),
    verbose,
    transcriptPath,
  });

  const draftScript = res.parsed?.draftScript;
  if (!draftScript?.scenes?.length) {
    throw new Error('Writer Agent failed to produce valid "draftScript.scenes".');
  }

  recordTurn(conversationLog, {
    stage: 'writer-draft',
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: `drafted-${draftScript.scenes.length}-beats`,
    filesTouched: ['script-draft.json'],
  });

  return {
    draftScript,
    reasoningChars: res.reasoningChars || 0,
  };
}

export async function runDirectorPlan({
  topic,
  style = 'kurzgesagt-3d',
  format = '16:9',
  writerDraft = null,
  lockedManifest = null,
  cfg,
  kitApiDoc,
  stylesDoc,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  const thinking = Boolean(cfg.enableThinking);
  const promptSummary = lockedManifest
    ? `Director Storyboard from Locked Manifest (${lockedManifest.scenes?.length || 0} beats)`
    : writerDraft
      ? `Director Align & Storyboard against Writer's ${writerDraft.scenes?.length || 0}-beat draft`
      : `Director Plan for "${topic}" (style=${style}, format=${format})`;

  const systemPrompt = [
    'You are the Director Agent of a 3D motion-graphics studio.',
    lockedManifest
      ? 'Design a cohesive per-scene 3D storyboard (`storyboard`) strictly matching the user-provided LOCKED manifest (`lockedManifest`). The narration script, scene count, scene `id`s, `voice`, `speed`, `style`, and `format` are LOCKED and MUST NOT be altered.'
      : writerDraft
        ? 'Review the Writer Agent draft script, design the cohesive per-scene 3D storyboard (`storyboard`), and provide crisp alignment notes (`directorNotesForWriter`) if narration phrasing or pacing should be tightened so Animators and TTS stay perfectly synchronized.'
        : 'Design a cohesive ~30-second explainer film plan (manifest + detailed per-scene storyboard) before Animator sub-agents build individual scenes and an Editor sub-agent stitches them together.',
    '',
    '## Visual Styles & Kit Constraints',
    stylesDoc,
    '',
    kitApiDoc,
    '',
    '## Physical Realism & Multi-Scene Continuity Rules',
    '- Establish a consistent shared world coordinate system (e.g. countertop/ground top surface fixed at Y = 0) with named `anchors` (e.g. `{ "bowl": [-3.2, 0, 0], "skillet": [0, 0, 0], "plate": [3.2, 0, 0] }`). Never let containers, trays, bowls, or pedestals float above Y = 0.',
    '- Define canonical reusable 3D hero props in `storyboard.sharedProps` so the Early Editor builds them ONCE in `props.tsx` and every parallel Animator imports the exact same prop geometry, scale, and colors — zero cross-scene drift.',
    '- Define explicit `startState` and `endState` handoff poses for every scene so Scene N at `progress = 1` matches Scene N+1 at `progress = 0` identically (crisp seamless handoff, zero double-rendering).',
    '- Keep item counts strictly consistent across scenes (e.g., 3 eggs cracked -> golden batter -> 1 rolled omelette).',
    '- Choose high-contrast `palette.skyTop` / `palette.skyBottom` (e.g. dark slate or deep warm evening sky) so `#FFFDF7` / `#FFC83D` KineticLabels at the top are always crisp and legible.',
    '',
    'Return ONLY valid JSON with this exact shape:',
    '{',
    ...(lockedManifest
      ? []
      : [
          '  "directorNotesForWriter": "Concise adjustments for Writer to tighten narration/visual match (or \'Approved as drafted\' if none needed).",',
          '  "manifest": {',
          '    "title": "...",',
          '    "topic": "...",',
          '    "style": "...",',
          '    "theme": "kurzgesagt-cosmos|kurzgesagt-daylight|kurzgesagt-sunset|midnight-neon|editorial-warm|blueprint-tech|emerald-studio",',
          '    "voice": "af_heart",',
          '    "speed": 1.05,',
          '    "format": "16:9",',
          '    "captions": { "enabled": true, "style": "word-highlight" },',
          '    "scenes": [{ "id": "...", "sfx": "none|whoosh|pop", "narration": "..." }]',
          '  },',
        ]),
    '  "storyboard": {',
    '    "sharedEnvironment": {',
    '      "description": "Describe shared countertop/ground Y=0 surface, lighting, backdrop, and spatial zones.",',
    '      "skyTop": "#232736",',
    '      "skyBottom": "#4C3B34",',
    '      "groundColor": "#DFC7A7",',
    '      "groundShadow": "#B89772"',
    '    },',
    '    "anchors": { "center": [0, 0, 0] },',
    '    "palette": { "accent": "#FFC83D", "labelText": "#FFFDF7" },',
    '    "sharedProps": [',
    '      {',
    '        "componentName": "SkilletProp",',
    '        "description": "Reusable parameterized 3D hero prop built once in props.tsx",',
    '        "defaultAnchor": "center",',
    '        "propsSignature": "position?: Vec3; tiltZ?: number; heat?: number"',
    '      }',
    '    ],',
    '    "scenePlans": [',
    '      {',
    '        "index": 1,',
    '        "id": "...",',
    '        "visualGoal": "...",',
    '        "objects": ["list sharedProps imported from ../props plus beat-local meshes/effects"],',
    '        "startState": "Exact pose/state of shared props at progress=0 (MUST match previous scene endState)",',
    '        "endState": "Exact pose/state of shared props at progress=1 (MUST match next scene startState)",',
    '        "physicsAndGrounding": "Exact Y=0 resting planes, container rim clearance, drop trajectories, zero clipping rules",',
    '        "motionChoreography": "How props animate strictly with progress (0..1)",',
    '        "kineticLabel": { "text": "2-5 concise words", "accentWord": "...", "position": "top-left|top-right|top-center" },',
    '        "cameraStart": { "position": [0, 3.2, 7.5], "lookAt": [0, 0.5, 0], "fov": 38 },',
    '        "cameraEnd": { "position": [1.2, 2.8, 6.2], "lookAt": [0, 0.5, 0], "fov": 36 },',
    '        "transitionOut": "How elements hand off cleanly into the next scene"',
    '      }',
    '    ]',
    '  }',
    '}',
    reasoningBudgetDirective(cfg),
  ].join('\n');

  const userPrompt = [
    `Topic: ${topic}`,
    `Visual style: ${style}`,
    `Format: ${format}`,
    lockedManifest
      ? `\n## LOCKED Manifest (DO NOT alter scene count, ids, narration, voice, speed, style, or format)\n${JSON.stringify(lockedManifest, null, 2)}`
      : writerDraft
        ? `\n## Writer Agent Draft Script\n${JSON.stringify(writerDraft, null, 2)}`
        : '',
    'Requirements:',
    lockedManifest
      ? `- \`storyboard.scenePlans\` MUST contain exactly ${lockedManifest.scenes.length} scene plan(s), matching \`lockedManifest.scenes\` 1-for-1 in length, order, and exact \`id\` (${lockedManifest.scenes.map((s) => s.id).join(', ')}).`
      : '- Plan 5 to 6 scenes by default — or honor the exact scene count if the topic/prompt or Writer draft specifies one, keeping total narration ~55–85 spoken words (~15–25 words per scene).',
    '- `storyboard.scenePlans` MUST match `manifest.scenes` 1-for-1 in length, order, and `id`.',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callLocalModel({
    cfg,
    label: lockedManifest
      ? 'Director: Storyboard from Locked Manifest'
      : writerDraft
        ? 'Director: Align Script & Storyboard'
        : 'Director: Storyboard & Scene Plan',
    promptSummary,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    jsonMode: true,
    thinking,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    temperature: 0.35,
    maxTokens: leanMaxTokens(thinking, cfg),
    verbose,
    transcriptPath,
  });

  const { manifest: parsedManifest, storyboard, directorNotesForWriter } = res.parsed || {};
  const resolvedManifest = lockedManifest || parsedManifest;
  if (!resolvedManifest?.scenes?.length || !storyboard?.scenePlans?.length) {
    throw new Error('Director failed to produce valid "manifest.scenes" and "storyboard.scenePlans".');
  }
  if (lockedManifest && storyboard.scenePlans.length !== lockedManifest.scenes.length) {
    throw new Error(
      `Director failed to match lockedManifest.scenes count 1-for-1 (expected ${lockedManifest.scenes.length}, got ${storyboard.scenePlans.length}).`,
    );
  }

  recordTurn(conversationLog, {
    stage: lockedManifest
      ? 'director-storyboard-from-locked-manifest'
      : writerDraft
        ? 'director-align-storyboard'
        : 'director-plan',
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: lockedManifest
      ? `storyboarded-locked-${lockedManifest.scenes.length}-scenes`
      : directorNotesForWriter
        ? `aligned-${resolvedManifest.scenes.length}-scenes: ${truncatePreview(directorNotesForWriter, 160)}`
        : `planned-${resolvedManifest.scenes.length}-scenes`,
    filesTouched: ['storyboard.json'],
  });

  return {
    manifest: resolvedManifest,
    storyboard,
    directorNotesForWriter: lockedManifest ? 'Locked manifest preserved.' : (directorNotesForWriter || 'Approved as drafted.'),
    reasoningChars: res.reasoningChars || 0,
  };
}

export async function runWriterFinalLock({
  writerDraft,
  directorManifest,
  storyboard,
  directorNotesForWriter,
  cfg,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  const thinking = Boolean(cfg.enableThinking);
  const lockBudget = Math.min(cfg.reasoningBudgetTokens || 1500, 1000);
  const promptSummary = `Writer Final Script Lock incorporating Director alignment notes: ${truncatePreview(directorNotesForWriter, 160)}`;

  const systemPrompt = [
    'You are the Writer Agent locking the final narration script (`manifest`) after reviewing the Director Agent’s storyboard and visual alignment notes.',
    'Ensure every scene narration flows naturally for Kokoro TTS, stays ~55–85 words total, and matches `storyboard.scenePlans` 1-for-1 in length, order, and scene `id`.',
    '',
    'Return ONLY valid JSON: { "summary": "what was tuned or locked", "manifest": { ...complete final manifest... } }',
    `Keep internal reasoning crisp and decisive (under ~${Math.round(lockBudget * 0.65)} words / ${lockBudget} tokens max) before emitting the final JSON.`,
  ].join('\n');

  const userPrompt = [
    `## Writer Draft\n${JSON.stringify(writerDraft, null, 2)}`,
    `## Director Notes\n${directorNotesForWriter}`,
    `## Director Proposed Manifest\n${JSON.stringify(directorManifest, null, 2)}`,
    `## Director Storyboard Scenes (preserve exact ids & order)\n${JSON.stringify(storyboard.scenePlans.map((s) => ({ index: s.index, id: s.id, visualGoal: s.visualGoal })), null, 2)}`,
  ].join('\n\n');

  const res = await callLocalModel({
    cfg,
    label: 'Writer Agent: Lock Final Script',
    promptSummary,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    jsonMode: true,
    thinking,
    reasoningBudgetTokens: lockBudget,
    temperature: 0.25,
    maxTokens: leanMaxTokens(thinking, { ...cfg, reasoningBudgetTokens: lockBudget }),
    verbose,
    transcriptPath,
  });

  const lockedManifest = res.parsed?.manifest || directorManifest;
  if (!lockedManifest?.scenes?.length) {
    throw new Error('Writer Agent failed to lock valid "manifest.scenes".');
  }

  recordTurn(conversationLog, {
    stage: 'writer-final-lock',
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: truncatePreview(res.parsed?.summary || `locked-${lockedManifest.scenes.length}-beats`, 180),
    filesTouched: ['manifest.json'],
  });

  return {
    manifest: lockedManifest,
    reasoningChars: res.reasoningChars || 0,
  };
}

export async function runEarlyEditorScaffold({
  outDir,
  manifest,
  storyboard,
  captions,
  cfg,
  kitApiDoc,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  const thinking = Boolean(cfg.enableThinking);
  const propsPath = path.join(outDir, 'props.tsx');
  const worldPath = path.join(outDir, 'World.tsx');
  const currentProps = fs.existsSync(propsPath) ? fs.readFileSync(propsPath, 'utf-8') : '';
  const currentWorld = fs.existsSync(worldPath) ? fs.readFileSync(worldPath, 'utf-8') : '';

  const systemPrompt = [
    'You are the Editor Sub-Agent running the EARLY SET & PROPS SCAFFOLD pass BEFORE the Parallel Animator Swarm starts.',
    'Your job is to establish a single canonical 3D prop library and shared stage (`props.tsx`) — and optionally refine `World.tsx` camera/sky settings — so every Animator imports the exact same reusable hero props, coordinates, and palette with zero cross-scene drift.',
    '',
    kitApiDoc,
    '',
    '## Early Editor Rules',
    '- Preserve the exported symbols in `props.tsx`: `Vec3`, `PALETTE`, `ANCHORS`, `SharedStageProps`, and `SharedStage`.',
    '- In `SharedStage`, keep the shared ground/countertop TOP surface strictly at `Y = 0` with warm studio lighting and clean framing (keep upper sky behind top KineticLabels clutter-free).',
    '- Implement every reusable hero prop listed in `storyboard.sharedProps` as a cleanly typed, parameterized React Three Fiber component exported from `props.tsx` (e.g. `export const SkilletProp: React.FC<{ position?: Vec3; tiltZ?: number; ... }> = ...`).',
    '- Make sure every prop sits flush at `Y = 0` when placed at its default anchor, uses clean procedural geometry (`cylinderGeometry`, `torusGeometry`, `capsuleGeometry`, `sphereGeometry`, `boxGeometry`), and passes only valid `KurzgesagtMaterial` props (never `emissive` on `KurzgesagtMaterial`).',
    '- Do NOT break `World.tsx`: if you return `World.tsx`, keep its `SCENE_COMPONENTS`, `isActive` crisp scene handoffs (no double-pan ghosting, no TS2774 truthiness checks on component functions), centered `<KineticLabel>` `left="0" right="0"`, and strictly ascending `CAMERA_TRACK` timestamps.',
    '- Never render HTML tags (`<div>`, `<span>`) or `<KineticLabel>` inside Three.js `<group>` children. Never use `useFrame()`.',
    '',
    reasoningBudgetDirective(cfg),
    'Return ONLY valid JSON: { "summary": "brief note", "files": { "props.tsx": "<complete TSX>", "World.tsx": "<optional refined World.tsx or omit to keep scaffold>" } }',
  ].join('\n');

  const promptSummary = `Early Editor authoring shared props.tsx (${(storyboard?.sharedProps || []).length} shared prop(s)) & SharedStage before Animator Swarm`;

  const textPrompt = [
    `Topic: ${manifest.topic || manifest.title} | Style: ${manifest.style} | Theme: ${manifest.theme} | Format: ${manifest.format}`,
    `Exact audio beat timings:\n${JSON.stringify(captions?.scenes || [], null, 2)}`,
    `Director Storyboard:\n${JSON.stringify(storyboard, null, 2)}`,
    '',
    '## Deterministic Scaffold props.tsx (extend and populate this)',
    `\`\`\`tsx\n${currentProps}\n\`\`\``,
    '',
    '## Deterministic Scaffold World.tsx (already wired to captions & stubs)',
    `\`\`\`tsx\n${currentWorld}\n\`\`\``,
  ].join('\n');

  const res = await callLocalModel({
    cfg,
    label: 'Editor Sub-Agent (Early Props & Stage Scaffold)',
    promptSummary,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: textPrompt },
    ],
    jsonMode: true,
    thinking,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    temperature: 0.25,
    maxTokens: leanMaxTokens(thinking, cfg),
    verbose,
    transcriptPath,
  });

  const filesObj = res.parsed?.files || {};
  if (typeof filesObj['props.tsx'] !== 'string' || !filesObj['props.tsx'].trim()) {
    throw new Error('Early Editor failed to return "files[\'props.tsx\']".');
  }

  for (const [relPath, fileContent] of Object.entries(filesObj)) {
    if (typeof fileContent === 'string' && fileContent.trim()) {
      const target = resolveSafePath(outDir, relPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, fileContent, 'utf-8');
    }
  }

  recordTurn(conversationLog, {
    stage: 'early-editor-scaffold',
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: truncatePreview(res.parsed?.summary || 'scaffolded-props-and-stage', 180),
    filesTouched: Object.keys(filesObj),
  });

  return {
    propsPath,
    filesTouched: Object.keys(filesObj),
    reasoningChars: res.reasoningChars || 0,
  };
}

async function runSingleAnimator({
  outDir,
  sceneIndex,
  scenePlan,
  sceneMeta,
  beatTiming,
  manifest,
  storyboard,
  revisionNotes,
  sceneStillPath,
  cfg,
  kitApiDoc,
  verbose,
  transcriptPath,
  conversationLog,
}) {
  const componentName = `Scene${sceneIndex}`;
  const isRevision = Boolean(revisionNotes);
  const thinking = isRevision && sceneStillPath && cfg.enableVision
    ? Boolean(cfg.enableVisionThinking)
    : Boolean(cfg.enableThinking);

  const sceneFilePath = path.join(outDir, 'scenes', `${componentName}.tsx`);
  const existingCode = isRevision && fs.existsSync(sceneFilePath)
    ? fs.readFileSync(sceneFilePath, 'utf-8')
    : null;
  const propsPath = path.join(outDir, 'props.tsx');
  const sharedPropsSource = fs.existsSync(propsPath)
    ? fs.readFileSync(propsPath, 'utf-8')
    : null;

  const systemPrompt = [
    `You are Animator Sub-Agent #${sceneIndex}, responsible strictly for building \`scenes/${componentName}.tsx\`.`,
    'You build ONE self-contained 3D scene component conforming to `SceneProps` from `./types`:',
    '```ts',
    SCENE_TYPES_SOURCE.trim(),
    '```',
    '',
    kitApiDoc,
    '',
    '## Animator Sub-Agent Rules',
    `- Export \`export const ${componentName}: React.FC<SceneProps> = ({ currentMs, beat, progress, envelope, frame, fps, theme }) => { ... };\`.`,
    '- IMPORT shared hero props, `ANCHORS`, and `PALETTE` from `../props`! NEVER rebuild duplicate versions of shared props (bowls, pans, plates, etc.) from scratch — use the exact exported components from `../props` so geometry, colors, and scale stay 100% identical across all scenes.',
    '- Honor `scenePlan.startState` at `progress = 0` and `scenePlan.endState` at `progress = 1` so Scene N hands off seamlessly into Scene N+1 with zero sudden jumps or orientation flips.',
    '- Return a Three.js `<group>` only (NEVER render `<WorldCanvas>`, `<CameraRig>`, `<SharedStage>`, HTML tags like `<div>`/`<span>`/`<p>`, or `<KineticLabel>` inside a Scene component — `World.tsx` already mounts `<SharedStage />`, `<CameraRig />`, lights, countertop, and HTML overlays, and putting HTML/KineticLabel inside Three.js crashes R3F with "Span/Div is not part of the THREE namespace").',
    '- Gate your group cleanly with `visible={envelope > 0.005}` and animate strictly with `progress` (0..1) and `currentMs`. Do NOT scale the entire scene from 0 at `progress = 0` if persistent shared props are already on stage from the previous beat.',
    '- Place resting props strictly on `Y = 0` (the shared countertop/floor in `<SharedStage />` sits with its top face at `Y = 0`).',
    '- Surface details (chips, nuts, chives, seeds, rivets) MUST sit proud on/outside parent surfaces (`r >= parentRadius * 0.96`), upright bowls use `thetaStart={Math.PI * 0.5}` + `thetaLength={Math.PI * 0.5}` with `side={THREE.DoubleSide}`, and never mutate state in `useFrame()`.',
    '- Avoid TypeScript errors: type Three.js vector tuples explicitly (`[number, number, number]`), and pass `KurzgesagtMaterial` props strictly (`color`, `shadowColor`, `rimColor`, `rimStrength`, `rimPower`, `opacity`, `transparent`, `flatShading`, `side` — never `emissive` on `KurzgesagtMaterial`, use `meshStandardMaterial` if emissive glow is needed).',
    '',
    reasoningBudgetDirective(cfg),
    'Return ONLY valid JSON: { "summary": "brief note", "files": { "scenes/' + componentName + '.tsx": "<complete TSX source>" } }',
  ].join('\n');

  const promptSummary = isRevision
    ? `Animator #${sceneIndex} revising ${componentName}.tsx: ${truncatePreview(revisionNotes, 180)}`
    : `Animator #${sceneIndex} creating ${componentName}.tsx (${scenePlan.id || sceneMeta?.id})`;

  const sharedEnvDesc =
    typeof storyboard.sharedEnvironment === 'string'
      ? storyboard.sharedEnvironment
      : JSON.stringify(storyboard.sharedEnvironment || { groundY: 0 });

  const textPrompt = [
    `Video Topic: ${manifest.topic || manifest.title}`,
    `Visual Style: ${manifest.style} | Theme: ${manifest.theme}`,
    `Shared Environment: ${sharedEnvDesc}`,
    '',
    sharedPropsSource
      ? `## Shared Props & Anchors Contract (import from '../props')\n\`\`\`tsx\n${sharedPropsSource}\n\`\`\`\n`
      : '',
    `## Your Assigned Scene (#${sceneIndex}: ${scenePlan.id || sceneMeta?.id})`,
    `Narration during this scene: "${sceneMeta?.narration || ''}"`,
    `Audio Timing: startMs=${beatTiming?.startMs ?? 0}, endMs=${beatTiming?.endMs ?? 5000}, durationMs=${beatTiming?.durationMs ?? 5000}`,
    `Scene Storyboard Plan (honor exact startState -> endState handoff):\n${JSON.stringify(scenePlan, null, 2)}`,
    existingCode ? `\n## Current scenes/${componentName}.tsx\n\`\`\`tsx\n${existingCode}\n\`\`\`` : '',
    revisionNotes ? `\n## Director Revision Instructions (MUST FIX)\n${revisionNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callWithVisionFallback({
    cfg,
    systemContent: systemPrompt,
    textPrompt,
    stillPaths: isRevision && sceneStillPath ? [sceneStillPath] : [],
    thinking,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    label: `Animator Sub-Agent #${sceneIndex} (${componentName})`,
    promptSummary,
    temperature: 0.3,
    maxTokens: leanMaxTokens(thinking, cfg),
    verbose,
    transcriptPath,
  });

  const codeMap = res.parsed?.files || {};
  const relKey =
    Object.keys(codeMap).find((k) => k.endsWith(`${componentName}.tsx`)) ||
    `scenes/${componentName}.tsx`;
  const source = codeMap[relKey] || res.parsed?.code;
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error(`Animator #${sceneIndex} returned no TSX source for scenes/${componentName}.tsx`);
  }

  const targetPath = resolveSafePath(outDir, `scenes/${componentName}.tsx`);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, source, 'utf-8');

  recordTurn(conversationLog, {
    stage: `animator-scene-${sceneIndex}${isRevision ? '-revise' : ''}`,
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: isRevision ? `revised-${componentName}` : `authored-${componentName}`,
    filesTouched: [`scenes/${componentName}.tsx`],
  });

  return {
    sceneIndex,
    file: targetPath,
    reasoningChars: res.reasoningChars || 0,
    visionUsed: res.visionUsed,
    visionFallback: res.visionFallback,
  };
}

export async function runAnimatorSwarm({
  outDir,
  manifest,
  storyboard,
  captions,
  sceneIndices,
  revisionNotesByScene = {},
  stills = [],
  cfg,
  kitApiDoc,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  writeSceneTypes(outDir);

  const totalScenes = manifest.scenes.length;
  const targets =
    Array.isArray(sceneIndices) && sceneIndices.length > 0
      ? sceneIndices
      : Array.from({ length: totalScenes }, (_, idx) => idx + 1);

  const concurrency = Math.max(1, Math.min(cfg.animatorConcurrency || 2, targets.length));
  const results = [];
  let cursor = 0;

  async function worker() {
    while (cursor < targets.length) {
      const myPos = cursor;
      cursor += 1;
      const sceneIndex = targets[myPos];
      const sceneMeta = manifest.scenes[sceneIndex - 1] || {};
      const scenePlan =
        storyboard.scenePlans.find((p) => Number(p.index) === sceneIndex) ||
        storyboard.scenePlans[sceneIndex - 1] ||
        { index: sceneIndex, id: sceneMeta.id };
      const beatTiming = (captions?.scenes || [])[sceneIndex - 1] || null;
      const revisionNotes = revisionNotesByScene[String(sceneIndex)] || revisionNotesByScene[sceneIndex] || '';
      const stillPath = stills.find((p) => path.basename(p) === `scene-${sceneIndex}.png`) || null;

      const res = await runSingleAnimator({
        outDir,
        sceneIndex,
        scenePlan,
        sceneMeta,
        beatTiming,
        manifest,
        storyboard,
        revisionNotes,
        sceneStillPath: stillPath,
        cfg,
        kitApiDoc,
        verbose,
        transcriptPath,
        conversationLog,
      });
      results.push(res);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  results.sort((a, b) => a.sceneIndex - b.sceneIndex);

  return {
    runs: results.length,
    concurrency,
    files: results.map((r) => r.file),
    reasoningChars: results.reduce((sum, r) => sum + (r.reasoningChars || 0), 0),
    visionUsed: results.some((r) => r.visionUsed),
    visionFallback: results.some((r) => r.visionFallback),
  };
}

export async function runEditorStitch({
  outDir,
  manifest,
  storyboard,
  captions,
  editorNotes = '',
  stills = [],
  cfg,
  kitApiDoc,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  const isRevision = Boolean(editorNotes);
  const thinking = isRevision && cfg.enableVision && stills.length > 0
    ? Boolean(cfg.enableVisionThinking)
    : Boolean(cfg.enableThinking);

  const scenesDir = path.join(outDir, 'scenes');
  const sceneFiles = fs
    .readdirSync(scenesDir)
    .filter((f) => /^Scene\d+\.tsx$/.test(f))
    .sort((a, b) => Number.parseInt(a.slice(5), 10) - Number.parseInt(b.slice(5), 10));

  const sceneSources = sceneFiles
    .map((file) => `### scenes/${file}\n\`\`\`tsx\n${fs.readFileSync(path.join(scenesDir, file), 'utf-8')}\n\`\`\``)
    .join('\n\n');

  const worldPath = path.join(outDir, 'World.tsx');
  const existingWorld = fs.existsSync(worldPath)
    ? fs.readFileSync(worldPath, 'utf-8')
    : null;
  const propsPath = path.join(outDir, 'props.tsx');
  const existingProps = fs.existsSync(propsPath)
    ? fs.readFileSync(propsPath, 'utf-8')
    : null;

  const beatTimings = captions?.scenes || [];
  const durationMs = captions?.durationMs || 30000;

  const systemPrompt = [
    'You are the Editor Sub-Agent performing FINAL CUT & TRANSITION SYNC on the assembled 3D motion-graphics film.',
    'Review the Early Editor\'s `World.tsx` + `props.tsx` alongside the Animator swarm\'s `scenes/Scene*.tsx` files, and refine camera sweeps, lighting, label timing, or shared prop polish so every beat flows seamlessly.',
    '',
    kitApiDoc,
    '',
    '## Editor Responsibilities',
    '- Keep `<WorldCanvas width={width} height={height} theme={theme} skyTop={...} skyBottom={...} overlay={...}>` and `<SharedStage />` from `./props` grounded cleanly at `Y = 0`.',
    '- Preserve crisp, non-ghosting active scene handoffs (`isActive` per beat — do NOT add 700ms double-pan cross-fade overlaps or TS2774 truthiness checks on component functions).',
    '- Refine `<CameraRig keyframes={CAMERA_TRACK} currentMs={currentMs} frame={frame} fps={fps} driftAmplitude={0.04} />` with strictly ascending `ms` timestamps and elevated 3/4 angles so pan/bowl interiors read clearly.',
    '- Keep `<KineticLabel>` overlays strictly inside `<WorldCanvas overlay={...}>`, ALWAYS pass `left="0"` and `right="0"` when `align="center"`, and end each label slightly before the next beat (`beat.endMs - 140`) so zero ghosted label bleed occurs on transitions.',
    '- Never use `useFrame()`. Export `World: WorldComponent` from `World.tsx` and `export { World } from \'./World\';` from `index.ts`.',
    '',
    reasoningBudgetDirective(cfg),
    'Return ONLY valid JSON: { "summary": "brief note", "files": { "World.tsx": "<complete TSX>", "props.tsx": "<optional updated props.tsx if shared prop/stage tweak needed>", "index.ts": "export { World } from \'./World\';\\n" } }',
  ].join('\n');

  const promptSummary = isRevision
    ? `Editor updating World.tsx / props.tsx transitions & sync: ${truncatePreview(editorNotes, 180)}`
    : `Editor final-cut polish across ${sceneFiles.length} scenes (${durationMs}ms)`;

  const textPrompt = [
    `Topic: ${manifest.topic || manifest.title} | Style: ${manifest.style} | Format: ${manifest.format}`,
    `Total audio durationMs: ${durationMs}`,
    `Exact audio beat timings:\n${JSON.stringify(beatTimings, null, 2)}`,
    `Director Storyboard:\n${JSON.stringify(storyboard, null, 2)}`,
    existingProps ? `\n## Current props.tsx\n\`\`\`tsx\n${existingProps}\n\`\`\`` : '',
    existingWorld ? `\n## Current World.tsx\n\`\`\`tsx\n${existingWorld}\n\`\`\`` : '',
    '',
    '## Scene Components From Animator Swarm',
    sceneSources,
    editorNotes ? `\n## Director Editor Revision Notes (MUST FIX)\n${editorNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const attachedTransitionStills = isRevision
    ? stills.filter((p) => path.basename(p).startsWith('transition-')).slice(0, 4)
    : [];

  const res = await callWithVisionFallback({
    cfg,
    systemContent: systemPrompt,
    textPrompt,
    stillPaths: attachedTransitionStills,
    thinking,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    label: isRevision ? 'Editor Sub-Agent (Revise Transitions/Sync)' : 'Editor Sub-Agent (Stitch World)',
    promptSummary,
    temperature: 0.25,
    maxTokens: leanMaxTokens(thinking, cfg),
    verbose,
    transcriptPath,
  });

  const filesObj = res.parsed?.files || {};
  if (!filesObj['World.tsx']) {
    throw new Error('Editor failed to return "files.World.tsx".');
  }

  for (const [relPath, fileContent] of Object.entries(filesObj)) {
    if (typeof fileContent === 'string') {
      const target = resolveSafePath(outDir, relPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, fileContent, 'utf-8');
    }
  }
  const indexPath = path.join(outDir, 'index.ts');
  if (!filesObj['index.ts'] && !fs.existsSync(indexPath)) {
    fs.writeFileSync(indexPath, "export { World } from './World';\n", 'utf-8');
  }

  recordTurn(conversationLog, {
    stage: isRevision ? 'editor-revise' : 'editor-stitch',
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: 'stitched-world',
    filesTouched: Object.keys(filesObj),
  });

  return {
    reasoningChars: res.reasoningChars || 0,
    visionUsed: res.visionUsed,
    visionFallback: res.visionFallback,
  };
}

export async function runDirectorReview({
  outDir,
  manifest,
  storyboard,
  captions,
  stills,
  iteration,
  cfg,
  kitApiDoc,
  verbose = false,
  transcriptPath = null,
  conversationLog = null,
}) {
  const sceneStills = (stills || [])
    .filter((p) => path.basename(p).startsWith('scene-') && fs.existsSync(p))
    .slice(0, 6);
  const transitionStills = (stills || [])
    .filter((p) => path.basename(p).startsWith('transition-') && fs.existsSync(p))
    .slice(0, 4);
  const allStills = [...sceneStills, ...transitionStills];

  const scenesDir = path.join(outDir, 'scenes');
  const sceneSources = fs.existsSync(scenesDir)
    ? fs
        .readdirSync(scenesDir)
        .filter((f) => /^Scene\d+\.tsx$/.test(f))
        .sort()
        .map((f) => `### scenes/${f}\n\`\`\`tsx\n${fs.readFileSync(path.join(scenesDir, f), 'utf-8')}\n\`\`\``)
        .join('\n\n')
    : '';
  const worldSource = fs.existsSync(path.join(outDir, 'World.tsx'))
    ? fs.readFileSync(path.join(outDir, 'World.tsx'), 'utf-8')
    : '';
  const propsSource = fs.existsSync(path.join(outDir, 'props.tsx'))
    ? fs.readFileSync(path.join(outDir, 'props.tsx'), 'utf-8')
    : '';

  const thinking = cfg.enableVision && allStills.length > 0
    ? Boolean(cfg.enableVisionThinking)
    : Boolean(cfg.enableThinking);

  const systemPrompt = [
    'You are the Director Agent performing the FINAL visual & technical judgment of the assembled explainer video.',
    'Inspect every rendered scene still and transition still carefully alongside the scene and editor code.',
    'Judge strictly on:',
    '1. No Overlaps or Clipping: Props, ingredients, scoops, bowls, trays, ovens, walls, labels, and captions never intersect or block key subjects.',
    '2. Physics & Grounding: Every resting object (bowls, trays, ovens, plates) sits flush on Y=0 or inside its container — never floating in mid-air or poking through a bowl bottom. Dropped ingredients fall convincingly from above.',
    '3. Story & Item Consistency: Item counts and receptacles remain coherent across beats (e.g. dough in mixing bowl -> 6 dough balls on flat rectangular tray -> 6 baked cookies).',
    '4. Smooth Transitions & Audio Sync: Transition stills show smooth hand-offs synced to captions/audio with zero jittery oscillation, zero abrupt cuts, and no beat bleeding prematurely into an earlier beat.',
    '',
    kitApiDoc,
    '',
    reasoningBudgetDirective(cfg),
    'Return ONLY valid JSON:',
    '{',
    '  "approved": boolean,',
    '  "summary": "clear overall verdict and what passed or needs fixing",',
    '  "issues": ["specific visual/physics/transition issue spotted"],',
    '  "sceneRevisions": { "1": "concrete fix instructions for Animator #1 (omit key if scene is clean)" },',
    '  "editorNotes": "concrete transition/camera/ground/audio-sync fix instructions for Editor (empty string if clean)"',
    '}',
  ].join('\n');

  const textPrompt = [
    `Director Final QA Review Pass #${iteration}`,
    `Manifest scenes + timing:\n${JSON.stringify(captions?.scenes || manifest.scenes, null, 2)}`,
    `Storyboard:\n${JSON.stringify(storyboard, null, 2)}`,
    '',
    '## Current World.tsx (Editor)',
    `\`\`\`tsx\n${worldSource}\n\`\`\``,
    propsSource ? `\n## Current props.tsx (Shared Props & Stage)\n\`\`\`tsx\n${propsSource}\n\`\`\`` : '',
    '',
    '## Current Scene Modules (Animators)',
    sceneSources,
  ].filter(Boolean).join('\n');

  const promptSummary = `Director Final Review #${iteration} evaluating ${allStills.length} still(s) + transitions`;

  const res = await callWithVisionFallback({
    cfg,
    systemContent: systemPrompt,
    textPrompt,
    stillPaths: allStills,
    thinking,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    label: `Director Final Review #${iteration}`,
    promptSummary,
    temperature: 0.2,
    maxTokens: leanMaxTokens(thinking, cfg),
    verbose,
    transcriptPath,
  });

  const verdict = res.parsed || {};
  const sceneRevisions =
    verdict.sceneRevisions && typeof verdict.sceneRevisions === 'object'
      ? Object.fromEntries(
          Object.entries(verdict.sceneRevisions).filter(
            ([, note]) => typeof note === 'string' && note.trim().length > 0,
          ),
        )
      : {};
  const editorNotes = typeof verdict.editorNotes === 'string' ? verdict.editorNotes.trim() : '';
  const approved = Boolean(verdict.approved) && Object.keys(sceneRevisions).length === 0 && !editorNotes;

  recordTurn(conversationLog, {
    stage: `director-review-${iteration}`,
    promptSummary,
    reasoning: res.reasoning,
    reasoningChars: res.reasoningChars,
    decision: approved ? 'approved' : 'revisions-requested',
    issues: verdict.issues,
    filesTouched: [
      ...Object.keys(sceneRevisions).map((k) => `scenes/Scene${k}.tsx`),
      ...(editorNotes ? ['World.tsx'] : []),
    ],
  });

  return {
    approved,
    summary: verdict.summary || '',
    issues: Array.isArray(verdict.issues) ? verdict.issues : [],
    sceneRevisions,
    editorNotes,
    reasoningChars: res.reasoningChars || 0,
    visionUsed: res.visionUsed,
    visionThinkingUsed: res.visionUsed && thinking,
    visionFallback: res.visionFallback,
  };
}
