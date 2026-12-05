#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

export const LOCAL_CONFIG_FILENAME = '.explainer-video.json';
export const LEGACY_LOCAL_CONFIG_FILENAME = '.video-explainer.json';
export const GLOBAL_CONFIG_DIR = path.join(os.homedir(), '.config', 'explainer-video');
export const GLOBAL_CONFIG_PATH = path.join(GLOBAL_CONFIG_DIR, 'config.json');
export const LEGACY_GLOBAL_CONFIG_PATH = path.join(
  os.homedir(),
  '.config',
  'video-explainer',
  'config.json',
);
export const CONFIG_DIR = GLOBAL_CONFIG_DIR;
export const CONFIG_PATH = GLOBAL_CONFIG_PATH;
export const TEMPLATE_CONFIG_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'model-config.example.json',
);

export function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function normalizeProvider(provider) {
  const trimmed = String(provider || '').trim();
  if (trimmed === 'openai-compatible') {
    return 'openai-api-compatible';
  }
  return trimmed;
}

export function maskApiKey(key) {
  if (!key) {
    return null;
  }
  const str = String(key);
  if (str.length <= 6) {
    return '****';
  }
  return `****${str.slice(-4)}`;
}

export function resolveConfigPath(explicitPath) {
  const fromArgOrEnv =
    explicitPath ||
    process.env.EXPLAINER_VIDEO_CONFIG ||
    process.env.VIDEO_EXPLAINER_CONFIG;
  if (fromArgOrEnv) {
    const resolved = path.resolve(fromArgOrEnv);
    return { path: resolved, exists: fs.existsSync(resolved) };
  }

  const localPath = path.resolve(process.cwd(), LOCAL_CONFIG_FILENAME);
  if (fs.existsSync(localPath)) {
    return { path: localPath, exists: true };
  }

  const legacyLocalPath = path.resolve(process.cwd(), LEGACY_LOCAL_CONFIG_FILENAME);
  if (fs.existsSync(legacyLocalPath)) {
    return { path: legacyLocalPath, exists: true };
  }

  if (fs.existsSync(GLOBAL_CONFIG_PATH)) {
    return { path: GLOBAL_CONFIG_PATH, exists: true };
  }

  if (fs.existsSync(LEGACY_GLOBAL_CONFIG_PATH)) {
    return { path: LEGACY_GLOBAL_CONFIG_PATH, exists: true };
  }

  return { path: localPath, exists: false };
}

function parseBool(val, fallback) {
  if (typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') {
      return true;
    }
    if (lower === 'false' || lower === '0' || lower === 'no') {
      return false;
    }
  }
  return fallback;
}

function parseIntMin(val, fallback, min = 0) {
  const num = Number.parseInt(String(val ?? ''), 10);
  return Number.isFinite(num) && num >= min ? num : fallback;
}

function isPlaceholderModel(model) {
  return !model || String(model).trim().startsWith('YOUR_');
}

export function loadModelConfig(overrides = {}) {
  const resolved = resolveConfigPath(overrides.configPath);
  let stored = {};
  if (resolved.exists) {
    try {
      stored = JSON.parse(fs.readFileSync(resolved.path, 'utf-8'));
    } catch {
      stored = {};
    }
  }

  const provider =
    normalizeProvider(
      overrides.provider ||
        process.env.EXPLAINER_VIDEO_PROVIDER ||
        process.env.VIDEO_EXPLAINER_PROVIDER ||
        stored.provider ||
        'harness',
    ) || 'harness';

  if (provider !== 'harness' && provider !== 'openai-api-compatible') {
    throw new Error(
      `Unsupported provider "${provider}". Use "harness" or "openai-api-compatible".`,
    );
  }

  const baseUrl = normalizeBaseUrl(
    overrides.baseUrl ||
      process.env.EXPLAINER_VIDEO_BASE_URL ||
      process.env.VIDEO_EXPLAINER_BASE_URL ||
      stored.baseUrl ||
      '',
  );
  const model = (
    overrides.model ||
    process.env.EXPLAINER_VIDEO_MODEL ||
    process.env.VIDEO_EXPLAINER_MODEL ||
    stored.model ||
    ''
  ).trim();
  const apiKey =
    overrides.apiKey ||
    process.env.EXPLAINER_VIDEO_API_KEY ||
    process.env.VIDEO_EXPLAINER_API_KEY ||
    stored.apiKey ||
    '';

  const enableWriterAgent = parseBool(
    overrides.enableWriterAgent ??
      process.env.EXPLAINER_VIDEO_ENABLE_WRITER_AGENT ??
      process.env.VIDEO_EXPLAINER_ENABLE_WRITER_AGENT ??
      stored.enableWriterAgent,
    true,
  );
  const maxWriterDirectorRounds = parseIntMin(
    overrides.maxWriterDirectorRounds ??
      process.env.EXPLAINER_VIDEO_MAX_WRITER_DIRECTOR_ROUNDS ??
      process.env.VIDEO_EXPLAINER_MAX_WRITER_DIRECTOR_ROUNDS ??
      stored.maxWriterDirectorRounds,
    1,
    0,
  );
  const enableMultiAgentSwarm = parseBool(
    overrides.enableMultiAgentSwarm ??
      process.env.EXPLAINER_VIDEO_ENABLE_MULTI_AGENT_SWARM ??
      process.env.VIDEO_EXPLAINER_ENABLE_MULTI_AGENT_SWARM ??
      stored.enableMultiAgentSwarm,
    true,
  );
  const animatorConcurrency = parseIntMin(
    overrides.animatorConcurrency ??
      process.env.EXPLAINER_VIDEO_ANIMATOR_CONCURRENCY ??
      process.env.VIDEO_EXPLAINER_ANIMATOR_CONCURRENCY ??
      stored.animatorConcurrency,
    2,
    1,
  );
  const reasoningBudgetTokens = parseIntMin(
    overrides.reasoningBudgetTokens ??
      process.env.EXPLAINER_VIDEO_REASONING_BUDGET_TOKENS ??
      process.env.VIDEO_EXPLAINER_REASONING_BUDGET_TOKENS ??
      stored.reasoningBudgetTokens,
    1500,
    256,
  );
  const enableVision = parseBool(
    overrides.enableVision ??
      overrides.vision ??
      process.env.EXPLAINER_VIDEO_ENABLE_VISION ??
      process.env.EXPLAINER_VIDEO_VISION ??
      process.env.VIDEO_EXPLAINER_ENABLE_VISION ??
      process.env.VIDEO_EXPLAINER_VISION ??
      stored.enableVision ??
      stored.vision,
    true,
  );
  const enableThinking = parseBool(
    overrides.enableThinking ??
      process.env.EXPLAINER_VIDEO_ENABLE_THINKING ??
      process.env.VIDEO_EXPLAINER_ENABLE_THINKING ??
      stored.enableThinking,
    true,
  );
  const enableVisionThinking = parseBool(
    overrides.enableVisionThinking ??
      process.env.EXPLAINER_VIDEO_ENABLE_VISION_THINKING ??
      process.env.VIDEO_EXPLAINER_ENABLE_VISION_THINKING ??
      stored.enableVisionThinking,
    true,
  );
  const enableLocalSelfHeal = parseBool(
    overrides.enableLocalSelfHeal ??
      process.env.EXPLAINER_VIDEO_ENABLE_LOCAL_SELF_HEAL ??
      process.env.VIDEO_EXPLAINER_ENABLE_LOCAL_SELF_HEAL ??
      stored.enableLocalSelfHeal,
    true,
  );
  const enablePolishPass = parseBool(
    overrides.enablePolishPass ??
      process.env.EXPLAINER_VIDEO_ENABLE_POLISH_PASS ??
      process.env.VIDEO_EXPLAINER_ENABLE_POLISH_PASS ??
      stored.enablePolishPass,
    true,
  );
  const verboseLogs = parseBool(
    overrides.verboseLogs ??
      process.env.EXPLAINER_VIDEO_VERBOSE_LOGS ??
      process.env.VIDEO_EXPLAINER_VERBOSE_LOGS ??
      stored.verboseLogs,
    true,
  );
  const maxFixAttempts = parseIntMin(
    overrides.maxFixAttempts ??
      process.env.EXPLAINER_VIDEO_MAX_FIX_ATTEMPTS ??
      process.env.VIDEO_EXPLAINER_MAX_FIX_ATTEMPTS ??
      stored.maxFixAttempts,
    3,
    0,
  );
  const maxPolishAttempts = parseIntMin(
    overrides.maxPolishAttempts ??
      process.env.EXPLAINER_VIDEO_MAX_POLISH_ATTEMPTS ??
      process.env.VIDEO_EXPLAINER_MAX_POLISH_ATTEMPTS ??
      stored.maxPolishAttempts,
    1,
    0,
  );

  const configured =
    provider === 'harness'
      ? true
      : Boolean(baseUrl) && !isPlaceholderModel(model);

  const executionMode =
    provider === 'openai-api-compatible' && configured
      ? 'local-autonomous'
      : 'harness';

  return {
    provider,
    executionMode,
    baseUrl: baseUrl || undefined,
    model: model || undefined,
    apiKey: apiKey || undefined,
    enableWriterAgent,
    maxWriterDirectorRounds,
    enableMultiAgentSwarm,
    animatorConcurrency,
    reasoningBudgetTokens,
    enableVision,
    enableThinking,
    enableVisionThinking,
    enableLocalSelfHeal,
    enablePolishPass,
    verboseLogs,
    maxFixAttempts,
    maxPolishAttempts,
    configPath: resolved.path,
    configExists: resolved.exists,
    configured,
  };
}

function buildCapabilityFields(config) {
  return {
    enableWriterAgent: parseBool(config.enableWriterAgent, true),
    maxWriterDirectorRounds: parseIntMin(config.maxWriterDirectorRounds, 1, 0),
    enableMultiAgentSwarm: parseBool(config.enableMultiAgentSwarm, true),
    animatorConcurrency: parseIntMin(config.animatorConcurrency, 2, 1),
    reasoningBudgetTokens: parseIntMin(config.reasoningBudgetTokens, 1500, 256),
    enableVision: parseBool(config.enableVision ?? config.vision, true),
    enableThinking: parseBool(config.enableThinking, true),
    enableVisionThinking: parseBool(config.enableVisionThinking, true),
    enableLocalSelfHeal: parseBool(config.enableLocalSelfHeal, true),
    enablePolishPass: parseBool(config.enablePolishPass, true),
    verboseLogs: parseBool(config.verboseLogs, true),
    maxFixAttempts: parseIntMin(config.maxFixAttempts, 3, 0),
    maxPolishAttempts: parseIntMin(config.maxPolishAttempts, 1, 0),
  };
}

export function saveModelConfig(config, targetPath = GLOBAL_CONFIG_PATH) {
  const destPath = path.resolve(targetPath);
  fs.mkdirSync(path.dirname(destPath), { recursive: true, mode: 0o700 });

  const normalizedProvider = normalizeProvider(config.provider || 'harness') || 'harness';
  const capabilities = buildCapabilityFields(config);
  const payload =
    normalizedProvider === 'harness'
      ? {
          provider: 'harness',
          ...capabilities,
        }
      : {
          provider: 'openai-api-compatible',
          baseUrl: normalizeBaseUrl(config.baseUrl),
          model: String(config.model || '').trim(),
          apiKey: config.apiKey ? String(config.apiKey) : 'local',
          ...capabilities,
        };

  fs.writeFileSync(destPath, JSON.stringify(payload, null, 2) + '\n', {
    encoding: 'utf-8',
    mode: 0o600,
  });
  fs.chmodSync(destPath, 0o600);
  return payload;
}

export function initModelConfig({
  targetPath = path.resolve(process.cwd(), LOCAL_CONFIG_FILENAME),
  force = false,
  fromGlobal = false,
} = {}) {
  const destPath = path.resolve(targetPath);
  const alreadyExists = fs.existsSync(destPath);
  let created = false;

  if (!alreadyExists || force) {
    let templateData = {};
    if (fromGlobal && fs.existsSync(GLOBAL_CONFIG_PATH)) {
      try {
        templateData = JSON.parse(fs.readFileSync(GLOBAL_CONFIG_PATH, 'utf-8'));
      } catch {
        templateData = {};
      }
    }
    if (!templateData || Object.keys(templateData).length === 0) {
      templateData = JSON.parse(fs.readFileSync(TEMPLATE_CONFIG_PATH, 'utf-8'));
    }

    const payload = {
      provider:
        normalizeProvider(templateData.provider || 'openai-api-compatible') ||
        'openai-api-compatible',
      baseUrl: templateData.baseUrl || 'http://localhost:11434/v1',
      model: templateData.model || 'YOUR_MODEL_NAME',
      apiKey: templateData.apiKey || 'local',
      ...buildCapabilityFields(templateData),
    };

    fs.mkdirSync(path.dirname(destPath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(destPath, JSON.stringify(payload, null, 2) + '\n', {
      encoding: 'utf-8',
      mode: 0o600,
    });
    fs.chmodSync(destPath, 0o600);
    created = true;
  }

  const loaded = loadModelConfig({ configPath: destPath });
  return {
    created,
    ...formatMaskedConfig(loaded),
  };
}

export function formatMaskedConfig(cfg) {
  return {
    configPath: cfg.configPath,
    configExists: cfg.configExists,
    configured: cfg.configured,
    executionMode: cfg.executionMode,
    provider: cfg.provider,
    baseUrl: cfg.baseUrl || null,
    model: cfg.model || null,
    apiKey: maskApiKey(cfg.apiKey),
    enableWriterAgent: cfg.enableWriterAgent,
    maxWriterDirectorRounds: cfg.maxWriterDirectorRounds,
    enableMultiAgentSwarm: cfg.enableMultiAgentSwarm,
    animatorConcurrency: cfg.animatorConcurrency,
    reasoningBudgetTokens: cfg.reasoningBudgetTokens,
    enableVision: cfg.enableVision,
    enableThinking: cfg.enableThinking,
    enableVisionThinking: cfg.enableVisionThinking,
    enableLocalSelfHeal: cfg.enableLocalSelfHeal,
    enablePolishPass: cfg.enablePolishPass,
    verboseLogs: cfg.verboseLogs,
    maxFixAttempts: cfg.maxFixAttempts,
    maxPolishAttempts: cfg.maxPolishAttempts,
  };
}

const BOOLEAN_FLAGS = new Set([
  '--show',
  '--test',
  '--reset',
  '--init',
  '--global',
  '--force',
  '--from-global',
]);

function parseArgs(argv) {
  const args = {
    show: false,
    test: false,
    reset: false,
    init: false,
    global: false,
    force: false,
    fromGlobal: false,
    hasAction: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (BOOLEAN_FLAGS.has(flag)) {
      if (flag === '--from-global') {
        args.fromGlobal = true;
      } else {
        args[flag.slice(2)] = true;
      }
      args.hasAction = true;
    } else if (flag.startsWith('--')) {
      const key = flag.slice(2);
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error(`Missing value for --${key}`);
      }
      args[key] = val;
      args.hasAction = true;
      i += 1;
    }
  }
  return args;
}

async function runInteractiveWizard(targetPath) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    console.log('Explainer Video — Model Backend Configuration\n');
    console.log('1) Integrated harness model (Gemini, Claude, Codex, etc.) [default]');
    console.log('2) Locally hosted OpenAI-API-compatible model (Ollama, LM Studio, vLLM, llama.cpp)');
    const choice = (await rl.question('\nChoose provider [1/2] (default 1): ')).trim();

    if (choice !== '2') {
      saveModelConfig({ provider: 'harness' }, targetPath);
      console.log(JSON.stringify(formatMaskedConfig(loadModelConfig({ configPath: targetPath })), null, 2));
      return;
    }

    const baseUrlInput = await rl.question(
      'OpenAI-API-compatible Base URL (default http://localhost:11434/v1): ',
    );
    const baseUrl = normalizeBaseUrl(baseUrlInput || 'http://localhost:11434/v1');
    const model = (await rl.question('Model name (exact model ID served by your endpoint): ')).trim();
    if (!model) {
      throw new Error('Model name is required for openai-api-compatible provider.');
    }
    const apiKeyInput = await rl.question(
      'API key (optional, press Enter for "local"): ',
    );
    const apiKey = apiKeyInput.trim() || 'local';

    saveModelConfig(
      {
        provider: 'openai-api-compatible',
        baseUrl,
        model,
        apiKey,
      },
      targetPath,
    );
    console.log(JSON.stringify(formatMaskedConfig(loadModelConfig({ configPath: targetPath })), null, 2));
  } finally {
    rl.close();
  }
}

async function testEndpoint(cfg) {
  if (cfg.provider !== 'openai-api-compatible') {
    console.log(
      JSON.stringify(
        {
          ok: true,
          executionMode: cfg.executionMode,
          provider: 'harness',
          configPath: cfg.configPath,
          message: 'Using active harness model (no local endpoint test needed).',
        },
        null,
        2,
      ),
    );
    return;
  }
  if (!cfg.baseUrl || isPlaceholderModel(cfg.model)) {
    throw new Error(
      `Both baseUrl and model must be configured in ${cfg.configPath} before running --test.`,
    );
  }

  const url = `${cfg.baseUrl}/models`;
  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${cfg.apiKey || 'local'}`,
    },
  });
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Endpoint check failed (${resp.status}) at ${url}: ${body.slice(0, 300)}`);
  }
  const data = await resp.json();
  const availableModels = Array.isArray(data?.data)
    ? data.data.map((m) => m.id).slice(0, 20)
    : [];
  console.log(
    JSON.stringify(
      {
        ok: true,
        executionMode: cfg.executionMode,
        configPath: cfg.configPath,
        url,
        configuredModel: cfg.model,
        modelFound: availableModels.includes(cfg.model),
        availableModels,
      },
      null,
      2,
    ),
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const explicitTarget = args.global
    ? GLOBAL_CONFIG_PATH
    : args.config
      ? path.resolve(args.config)
      : undefined;

  if (!args.hasAction) {
    await runInteractiveWizard(explicitTarget || resolveConfigPath().path);
    return;
  }

  if (args.init) {
    const targetPath = args.global
      ? GLOBAL_CONFIG_PATH
      : path.resolve(args.config || LOCAL_CONFIG_FILENAME);
    const result = initModelConfig({
      targetPath,
      force: args.force,
      fromGlobal: args.fromGlobal,
    });
    console.log(JSON.stringify(result, null, 2));
    if (args.test) {
      await testEndpoint(loadModelConfig({ configPath: targetPath }));
    }
    return;
  }

  if (args.reset) {
    const targetPath = explicitTarget || resolveConfigPath().path;
    const current = loadModelConfig({ configPath: targetPath });
    saveModelConfig({ ...current, provider: 'harness' }, targetPath);
    console.log(JSON.stringify(formatMaskedConfig(loadModelConfig({ configPath: targetPath })), null, 2));
    return;
  }

  const provider = args.provider ? normalizeProvider(args.provider) : undefined;
  const baseUrl = args['base-url'];
  const model = args.model;
  const apiKey = args['api-key'];

  if (provider || baseUrl || model || apiKey) {
    const targetPath = explicitTarget || resolveConfigPath().path;
    const current = loadModelConfig({ configPath: explicitTarget });
    const nextProvider =
      provider || (baseUrl || model ? 'openai-api-compatible' : current.provider);
    if (nextProvider === 'harness') {
      saveModelConfig(
        {
          ...current,
          provider: 'harness',
        },
        targetPath,
      );
      console.log(JSON.stringify(formatMaskedConfig(loadModelConfig({ configPath: targetPath })), null, 2));
      if (args.test) {
        await testEndpoint(loadModelConfig({ configPath: targetPath }));
      }
      return;
    }

    const nextBaseUrl = normalizeBaseUrl(baseUrl || current.baseUrl || '');
    const nextModel = (model || current.model || '').trim();
    const nextApiKey = apiKey || current.apiKey || 'local';
    if (!nextBaseUrl) {
      throw new Error('--base-url is required for openai-api-compatible provider.');
    }
    if (isPlaceholderModel(nextModel)) {
      throw new Error('--model is required for openai-api-compatible provider.');
    }

    saveModelConfig(
      {
        ...current,
        provider: 'openai-api-compatible',
        baseUrl: nextBaseUrl,
        model: nextModel,
        apiKey: nextApiKey,
      },
      targetPath,
    );
    console.log(JSON.stringify(formatMaskedConfig(loadModelConfig({ configPath: targetPath })), null, 2));
  } else if (args.show) {
    console.log(JSON.stringify(formatMaskedConfig(loadModelConfig({ configPath: explicitTarget })), null, 2));
  }

  if (args.test) {
    await testEndpoint(loadModelConfig({ configPath: explicitTarget }));
  }
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
