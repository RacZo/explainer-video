#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FORMAT_TO_COMP = {
  '9:16': 'Explainer9x16',
  '16:9': 'Explainer16x9',
  '1:1': 'Explainer1x1',
};

const FPS = 30;
const SKIP_DIRS = new Set(['node_modules', 'stills', '.git']);
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.json']);

function parseArgs(argv) {
  const args = {
    stills: false,
    stillsOnly: false,
    typecheckOnly: false,
    skipTypecheck: false,
    stillScale: '0.5',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--stills') {
      args.stills = true;
    } else if (flag === '--stills-only') {
      args.stills = true;
      args.stillsOnly = true;
    } else if (flag === '--typecheck-only') {
      args.typecheckOnly = true;
    } else if (flag === '--skip-typecheck') {
      args.skipTypecheck = true;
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
    throw new Error(
      'Usage: render_video.mjs --project <videos/slug> [--format 16:9|9:16|1:1] [--out <path.mp4>] [--music <path>] [--gl angle|swiftshader|egl|vulkan|swangle] [--stills] [--stills-only] [--typecheck-only] [--still-scale 0.5] [--skip-typecheck]',
    );
  }
  return args;
}

function copyProjectCode(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyProjectCode(srcPath, destPath);
    } else if (
      entry.isFile() &&
      CODE_EXTS.has(path.extname(entry.name)) &&
      entry.name !== 'manifest.json' &&
      entry.name !== 'captions.json'
    ) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function runQuiet(cmd, cmdArgs, cwd) {
  try {
    execFileSync(cmd, cmdArgs, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    if (err.stdout?.length) {
      process.stdout.write(err.stdout);
    }
    if (err.stderr?.length) {
      process.stderr.write(err.stderr);
    }
    throw err;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectDir = path.resolve(args.project);
  const slug = path.basename(projectDir);

  const manifestPath = path.join(projectDir, 'manifest.json');
  const captionsPath = path.join(projectDir, 'captions.json');
  const indexTsPath = path.join(projectDir, 'index.ts');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json in ${projectDir}`);
  }
  if (!args.typecheckOnly && !fs.existsSync(captionsPath)) {
    throw new Error(`Missing captions.json in ${projectDir}. Run generate_narration.py first.`);
  }
  if (!fs.existsSync(indexTsPath)) {
    throw new Error(`Missing index.ts exporting World in ${projectDir}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const captions = args.typecheckOnly
    ? {}
    : JSON.parse(fs.readFileSync(captionsPath, 'utf-8'));

  const format = args.format || manifest.format || '16:9';
  const compId = FORMAT_TO_COMP[format];
  if (!compId) {
    throw new Error(`Unsupported format "${format}". Use 16:9, 9:16, or 1:1.`);
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const templateDir = path.resolve(scriptDir, '..', 'template');
  const publicDir = path.join(templateDir, 'public');
  const activeCodeDir = path.join(templateDir, 'src', '.active-video');
  const activeEntryPath = path.join(templateDir, 'src', 'entry-active.ts');
  const lockDir = path.join(templateDir, '.render-lock');

  // Acquire lightweight cross-process lock so parallel render_video.mjs calls never clobber .active-video
  const lockStart = Date.now();
  const lockTimeoutMs = 10 * 60 * 1000;
  const staleLockMs = 5 * 60 * 1000;
  let lockAcquired = false;
  while (!lockAcquired) {
    try {
      fs.mkdirSync(lockDir);
      fs.writeFileSync(path.join(lockDir, 'owner.txt'), `${process.pid} ${slug}\n`, 'utf-8');
      lockAcquired = true;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const stat = fs.statSync(lockDir);
          if (Date.now() - stat.mtimeMs > staleLockMs) {
            fs.rmSync(lockDir, { recursive: true, force: true });
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() - lockStart > lockTimeoutMs) {
          throw new Error(`Timed out waiting for render lock at ${lockDir}`);
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
      } else {
        throw err;
      }
    }
  }

  const stagedFiles = [];
  let tmpDir = null;
  let propsPath = null;
  let absOut = null;
  let sfxFile;
  let musicFile;

  try {
  if (!args.typecheckOnly) {
    const audioRel = captions.audioFile || 'narration.wav';
    const absAudio = path.join(projectDir, audioRel);
    if (!fs.existsSync(absAudio)) {
      throw new Error(`Missing audio file ${absAudio}`);
    }

    absOut = path.resolve(args.out || path.join(projectDir, `${slug}.mp4`));
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.mkdirSync(publicDir, { recursive: true });

    const stagePublicAsset = (srcPath, targetBase) => {
      const ext = path.extname(srcPath) || '.wav';
      const fileName = `${targetBase}${ext}`;
      const dest = path.join(publicDir, fileName);
      fs.copyFileSync(srcPath, dest);
      stagedFiles.push(dest);
      return fileName;
    };

    const audioFile = stagePublicAsset(absAudio, 'active-narration');

    if (captions.sfxFile) {
      const absSfx = path.join(projectDir, captions.sfxFile);
      if (fs.existsSync(absSfx)) {
        sfxFile = stagePublicAsset(absSfx, 'active-sfx');
      }
    }

    const musicSource = args.music || manifest.music;
    if (musicSource) {
      const absMusic = path.isAbsolute(musicSource)
        ? musicSource
        : path.resolve(projectDir, musicSource);
      if (!fs.existsSync(absMusic)) {
        throw new Error(`Background music file not found: ${absMusic}`);
      }
      musicFile = stagePublicAsset(absMusic, 'active-music');
    }

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-explainer-'));
    propsPath = path.join(tmpDir, 'props.json');
    fs.writeFileSync(
      propsPath,
      JSON.stringify({ manifest, captions, audioFile, sfxFile, musicFile }),
      'utf-8',
    );
  }

  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const glArgs = args.gl ? [`--gl=${args.gl}`] : [];
  const stillScale = args['still-scale'] || args.stillScale;

  fs.rmSync(activeCodeDir, { recursive: true, force: true });
    copyProjectCode(projectDir, activeCodeDir);

    const entrySource = [
      "import { registerRoot } from 'remotion';",
      "import { createRemotionRoot, type VideoManifest } from '@kit';",
      "import { World } from './.active-video/index';",
      '',
      `const initialManifest = ${JSON.stringify(manifest)} as VideoManifest;`,
      'registerRoot(createRemotionRoot({ World, defaultManifest: initialManifest }));',
      '',
    ].join('\n');
    fs.writeFileSync(activeEntryPath, entrySource, 'utf-8');

    if (!args.skipTypecheck) {
      runQuiet(npxCmd, ['tsc', '--noEmit'], templateDir);
    }

    if (args.typecheckOnly) {
      console.log(JSON.stringify({ typecheckOk: true }, null, 2));
      return;
    }

    if (!args.stillsOnly) {
      runQuiet(
        npxCmd,
        [
          'remotion',
          'render',
          'src/entry-active.ts',
          compId,
          absOut,
          `--props=${propsPath}`,
          '--log=error',
          ...glArgs,
        ],
        templateDir,
      );
    }

    const stills = [];
    if (args.stills) {
      const stillsDir = path.join(projectDir, 'stills');
      fs.mkdirSync(stillsDir, { recursive: true });
      const sceneTimings = captions.scenes || [];
      const totalFrames = Math.max(FPS, Math.ceil(((captions.durationMs || 30000) / 1000) * FPS));

      const renderStill = (stillName, targetMs) => {
        const frameNum = Math.max(0, Math.min(totalFrames - 1, Math.round((targetMs / 1000) * FPS)));
        const stillPath = path.join(stillsDir, stillName);
        runQuiet(
          npxCmd,
          [
            'remotion',
            'still',
            'src/entry-active.ts',
            compId,
            stillPath,
            `--frame=${frameNum}`,
            `--props=${propsPath}`,
            `--scale=${stillScale}`,
            '--log=error',
            ...glArgs,
          ],
          templateDir,
        );
        stills.push(stillPath);
      };

      for (let idx = 0; idx < manifest.scenes.length; idx += 1) {
        const timing = sceneTimings[idx];
        const midMs = timing
          ? (timing.startMs + timing.endMs) / 2
          : ((idx + 0.5) / manifest.scenes.length) * (captions.durationMs || 30000);
        renderStill(`scene-${idx + 1}.png`, midMs);
      }

      const maxTransitions = Math.min(sceneTimings.length - 1, 5);
      for (let i = 1; i <= maxTransitions; i += 1) {
        renderStill(`transition-${i}-${i + 1}.png`, sceneTimings[i].startMs);
      }
    }

    console.log(
      JSON.stringify(
        {
          videoPath: args.stillsOnly ? null : absOut,
          composition: compId,
          format,
          sfxEnabled: Boolean(sfxFile),
          musicEnabled: Boolean(musicFile),
          stills,
        },
        null,
        2,
      ),
    );
  } finally {
    for (const filePath of stagedFiles) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    if (fs.existsSync(activeEntryPath)) {
      fs.unlinkSync(activeEntryPath);
    }
    fs.rmSync(activeCodeDir, { recursive: true, force: true });
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    if (lockAcquired) {
      fs.rmSync(lockDir, { recursive: true, force: true });
    }
  }
}

main();
