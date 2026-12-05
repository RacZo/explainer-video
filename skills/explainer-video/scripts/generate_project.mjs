#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModelConfig, maskApiKey, normalizeBaseUrl } from './configure_model.mjs';
import { callLocalModel, resolveSafePath } from './local_llm.mjs';

export function slugify(text) {
  return (
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'explainer'
  );
}

function parseArgs(argv) {
  const args = {
    style: 'kurzgesagt-3d',
    format: '16:9',
    dryRun: false,
    verbose: false,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--dry-run') {
      args.dryRun = true;
    } else if (flag === '--verbose') {
      args.verbose = true;
    } else if (flag === '--quiet') {
      args.quiet = true;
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
  if (!args.topic) {
    throw new Error(
      'Usage: generate_project.mjs --topic "<topic>" [--slug <slug>] [--style <style>] [--format 16:9|9:16|1:1] [--out-dir <path>] [--config <path>] [--base-url <url>] [--model <name>] [--api-key <key>] [--verbose|--quiet] [--dry-run]',
    );
  }
  return args;
}

export async function generateProject({
  topic,
  slug,
  style = 'kurzgesagt-3d',
  format = '16:9',
  outDir,
  cfg,
  dryRun = false,
  verbose = false,
  transcriptPath = null,
}) {
  const resolvedSlug = slug || slugify(topic);
  const resolvedOutDir = path.resolve(outDir || path.join('videos', resolvedSlug));
  const skillDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const kitApiDoc = fs.readFileSync(path.join(skillDir, 'references', 'kit-api.md'), 'utf-8');
  const stylesDoc = fs.readFileSync(path.join(skillDir, 'references', 'styles.md'), 'utf-8');

  const systemPrompt = [
    'You are an expert Remotion + Three.js motion graphics engineer.',
    'Generate a continuous ~30-second explainer video project (no static slides, no PowerPoint cards, continuous camera movement).',
    '',
    '## Kit API & Rules',
    kitApiDoc,
    '',
    '## Visual Styles',
    stylesDoc,
    '',
    '## 3D Composition & Visual Quality Rules',
    '- Use exact `@kit` imports and props (`WorldCanvas`, `CameraRig`, `KineticLabel`, `KurzgesagtMaterial`, `beatProgress`, `beatEnvelope`, `lerp`, `lerpVec3`, `lerpColorHex`, `easeInOutCubic`).',
    '- Never bury surface details (chips, seeds, windows, rivets, panels, buttons) inside a parent sphere or cylinder: place them on or slightly proud of the outer surface (`r >= parentRadius * 0.96`).',
    '- Space foreground and background props cleanly in X/Z so moving props (trays, doors, vehicles, planets) never clip or collide with one another.',
    '- Keep bowls, cups, and open containers oriented upright (for Three.js hemisphere spheres use `thetaStart={Math.PI * 0.5}` and `thetaLength={Math.PI * 0.5}` with `side={THREE.DoubleSide}`).',
    '- Omit `flatShading` (`flatShading={false}`) for smooth rounded surfaces in claymation, 2D storytelling, and organic styles; reserve `flatShading` only for crisp faceted/low-poly geometry.',
    '- Ground the final reveal beat with cohesive staging (plate, pedestal, shadow-catching ground plane, or architectural base) rather than floating isolated shapes in mid-air.',
    '',
    'Return ONLY a valid JSON object with this exact shape:',
    '{',
    '  "manifest": { "title": "...", "topic": "...", "style": "...", "theme": "...", "voice": "af_heart", "speed": 1.05, "format": "16:9", "captions": { "enabled": true, "style": "word-highlight" }, "scenes": [{ "id": "...", "sfx": "none|whoosh|pop", "narration": "..." }] },',
    '  "files": { "World.tsx": "...", "index.ts": "export { World } from \'./World\';\\n" }',
    '}',
  ].join('\n');

  const userPrompt = [
    `Topic: ${topic}`,
    `Visual style: ${style}`,
    `Format: ${format}`,
    'Requirements:',
    '- 5 to 6 narrative beats totaling 70-85 spoken words in manifest.scenes[].narration.',
    '- Export `World` (`WorldComponent`) from `index.ts` and `World.tsx` using `@kit` imports.',
    '- Ensure TypeScript compiles cleanly under strict mode (`npx tsc --noEmit`) with all Three.js props typed properly.',
    '- Drive all Three.js animations deterministically from `currentMs`, `frame`, `fps`, and `beats` (never `useFrame()`).',
  ].join('\n');

  if (dryRun) {
    return {
      dryRun: true,
      endpoint: cfg?.baseUrl ? `${normalizeBaseUrl(cfg.baseUrl)}/chat/completions` : null,
      model: cfg?.model || null,
      apiKey: maskApiKey(cfg?.apiKey),
      configPath: cfg?.configPath || null,
      outDir: resolvedOutDir,
      style,
      format,
      enableThinking: Boolean(cfg?.enableThinking),
      enableVision: Boolean(cfg?.enableVision),
      enableVisionThinking: Boolean(cfg?.enableVisionThinking),
      enableLocalSelfHeal: Boolean(cfg?.enableLocalSelfHeal),
      enablePolishPass: Boolean(cfg?.enablePolishPass),
      verboseLogs: verbose || Boolean(cfg?.verboseLogs),
      systemPromptChars: systemPrompt.length,
      userPrompt,
    };
  }

  const thinking = Boolean(cfg?.enableThinking);
  const promptSummary = `Topic="${topic}" | style=${style} | format=${format}`;
  const { parsed, reasoning, reasoningChars } = await callLocalModel({
    cfg,
    label: 'Generate Initial Project',
    promptSummary,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    jsonMode: true,
    thinking,
    temperature: 0.35,
    maxTokens: thinking ? 16384 : 8192,
    verbose,
    transcriptPath,
  });

  if (!parsed?.manifest || !parsed?.files || typeof parsed.files !== 'object') {
    throw new Error('Model JSON missing required "manifest" or "files" object.');
  }

  fs.mkdirSync(resolvedOutDir, { recursive: true });
  const writtenFiles = [];

  const manifestPath = path.join(resolvedOutDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(parsed.manifest, null, 2) + '\n', 'utf-8');
  writtenFiles.push(manifestPath);

  for (const [relPath, fileContent] of Object.entries(parsed.files)) {
    const targetPath = resolveSafePath(resolvedOutDir, relPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, String(fileContent), 'utf-8');
    writtenFiles.push(targetPath);
  }

  if (!parsed.files['index.ts']) {
    const indexPath = path.join(resolvedOutDir, 'index.ts');
    if (!fs.existsSync(indexPath)) {
      fs.writeFileSync(indexPath, "export { World } from './World';\n", 'utf-8');
      writtenFiles.push(indexPath);
    }
  }

  return {
    outDir: resolvedOutDir,
    slug: resolvedSlug,
    model: cfg.model,
    manifest: parsed.manifest,
    writtenFiles,
    reasoning,
    reasoningChars,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg = loadModelConfig({
    configPath: args.config,
    baseUrl: args['base-url'],
    model: args.model,
    apiKey: args['api-key'],
    provider: args['base-url'] || args.model ? 'openai-api-compatible' : undefined,
  });
  const verbose = args.quiet ? false : (args.verbose || Boolean(cfg.verboseLogs));

  if (!args.dryRun && (cfg.provider !== 'openai-api-compatible' || !cfg.configured)) {
    throw new Error(
      `Local OpenAI-API-compatible model not configured. Run "node skills/explainer-video/scripts/configure_model.mjs --init" and fill in ${cfg.configPath}, or pass --base-url and --model.`,
    );
  }

  const result = await generateProject({
    topic: args.topic,
    slug: args.slug,
    style: args.style,
    format: args.format,
    outDir: args['out-dir'],
    cfg,
    dryRun: args.dryRun,
    verbose,
  });
  console.log(JSON.stringify(result, null, 2));
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
