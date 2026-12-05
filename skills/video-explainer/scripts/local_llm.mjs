#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { normalizeBaseUrl } from './configure_model.mjs';

export function extractJsonObject(rawText) {
  let cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const unclosedIdx = cleaned.search(/<think>/i);
  if (unclosedIdx !== -1) {
    const braceAfterThink = cleaned.indexOf('{', unclosedIdx);
    cleaned =
      braceAfterThink !== -1
        ? cleaned.slice(braceAfterThink).trim()
        : cleaned.slice(0, unclosedIdx).trim();
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    const fencedMatches = [...cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
    for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
      try {
        return JSON.parse(fencedMatches[i][1].trim());
      } catch {
        // try earlier fenced block
      }
    }
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Model response did not contain valid JSON.');
  }
}

function extractInlineThinkTags(rawText) {
  const matches = [...String(rawText || '').matchAll(/<think>([\s\S]*?)<\/think>/gi)];
  return matches.map((m) => m[1].trim()).filter(Boolean).join('\n\n');
}

export async function readCompletionStreamDetailed(
  resp,
  { onReasoningChunk, onContentChunk } = {},
) {
  const contentType = resp.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream')) {
    const data = await resp.json();
    const message = data?.choices?.[0]?.message || {};
    const content = typeof message.content === 'string' ? message.content : '';
    const reasoning =
      typeof message.reasoning_content === 'string'
        ? message.reasoning_content
        : extractInlineThinkTags(content);
    if (reasoning && onReasoningChunk) {
      onReasoningChunk(reasoning);
    }
    if (content && onContentChunk) {
      onContentChunk(content);
    }
    return {
      content,
      reasoning,
      reasoningChars: reasoning.length,
    };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let reasoning = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) {
        continue;
      }
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') {
        continue;
      }
      try {
        const chunk = JSON.parse(payload);
        const delta = chunk?.choices?.[0]?.delta || {};
        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
          reasoning += delta.reasoning_content;
          if (onReasoningChunk) {
            onReasoningChunk(delta.reasoning_content);
          }
        }
        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content;
          if (onContentChunk) {
            onContentChunk(delta.content);
          }
        }
      } catch {
        // ignore malformed keepalive chunk
      }
    }
  }

  if (!reasoning) {
    const inlineReasoning = extractInlineThinkTags(content);
    if (inlineReasoning) {
      reasoning = inlineReasoning;
      if (onReasoningChunk) {
        onReasoningChunk(inlineReasoning);
      }
    }
  }

  return { content, reasoning, reasoningChars: reasoning.length };
}

export async function readCompletionStream(resp) {
  const { content } = await readCompletionStreamDetailed(resp);
  return content;
}

export function resolveSafePath(outDir, relPath) {
  if (path.isAbsolute(relPath)) {
    throw new Error(`Unsafe absolute file path from model: ${relPath}`);
  }
  const resolved = path.resolve(outDir, relPath);
  const rel = path.relative(outDir, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Unsafe path traversal from model: ${relPath}`);
  }
  return resolved;
}

function appendTranscriptTurn({
  transcriptPath,
  model,
  label,
  thinking,
  attachedFiles,
  promptSummary,
  reasoning,
  content,
  parsed,
}) {
  if (!transcriptPath) {
    return;
  }
  fs.mkdirSync(path.dirname(transcriptPath), { recursive: true });
  const timestamp = new Date().toISOString();
  const lines = [
    `## ${label} (${timestamp})`,
    `- **Model**: \`${model}\` · **Thinking**: \`${Boolean(thinking)}\`${attachedFiles.length ? ` · **Images**: ${attachedFiles.map((f) => `\`${f}\``).join(', ')}` : ''}`,
  ];
  if (promptSummary) {
    lines.push(`- **Orchestrator Prompt**: ${promptSummary}`);
  }
  if (reasoning) {
    lines.push('', '### Local Model Reasoning', '```text', reasoning.trim(), '```');
  }
  lines.push('', '### Local Model Response');
  if (parsed && typeof parsed === 'object') {
    if (typeof parsed.approved === 'boolean' || typeof parsed.needsChanges === 'boolean') {
      lines.push(
        `- **Decision**: \`approved=${String(parsed.approved ?? null)}\`, \`needsChanges=${String(parsed.needsChanges ?? null)}\``,
      );
    }
    if (parsed.summary) {
      lines.push(`- **Summary**: ${parsed.summary}`);
    }
    if (Array.isArray(parsed.issues) && parsed.issues.length > 0) {
      lines.push('- **Issues Spotted**:');
      for (const issue of parsed.issues) {
        lines.push(`  - ${issue}`);
      }
    }
    if (parsed.files && typeof parsed.files === 'object') {
      lines.push(
        `- **Files Returned**: ${Object.keys(parsed.files).map((f) => `\`${f}\``).join(', ')}`,
      );
    }
    if (parsed.manifest?.title) {
      lines.push(`- **Manifest Title**: ${parsed.manifest.title} (${parsed.manifest.scenes?.length || 0} beats)`);
    }
  } else {
    lines.push('```text', String(content || '').slice(0, 1500), '```');
  }
  lines.push('', '---', '');
  fs.appendFileSync(transcriptPath, lines.join('\n'), 'utf-8');
}

async function requestCompletion({
  cfg,
  messages,
  useResponseFormat,
  thinking,
  reasoningBudgetTokens,
  temperature,
  maxTokens,
  onReasoningChunk,
}) {
  const endpoint = `${normalizeBaseUrl(cfg.baseUrl)}/chat/completions`;
  const baseBody = {
    model: cfg.model,
    temperature,
    max_tokens: maxTokens,
    stream: true,
    messages,
  };
  if (useResponseFormat) {
    baseBody.response_format = { type: 'json_object' };
  }

  const sendRequest = (body) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey || 'local'}`,
      },
      body: JSON.stringify(body),
    });

  let resp =
    thinking && reasoningBudgetTokens
      ? await sendRequest({
          ...baseBody,
          reasoning_budget: reasoningBudgetTokens,
          chat_template_kwargs: { enable_thinking: true },
        })
      : await sendRequest({
          ...baseBody,
          chat_template_kwargs: { enable_thinking: Boolean(thinking) },
        });

  if (resp.status === 400 && thinking && reasoningBudgetTokens) {
    resp = await sendRequest({
      ...baseBody,
      chat_template_kwargs: { enable_thinking: true },
    });
  }

  if (resp.status === 400) {
    resp = await sendRequest(baseBody);
  }

  if (resp.status === 400 && useResponseFormat) {
    const withoutResponseFormat = { ...baseBody };
    delete withoutResponseFormat.response_format;
    resp = await sendRequest(withoutResponseFormat);
  }

  if (!resp.ok) {
    const errText = await resp.text();
    const err = new Error(
      `Model API error (${resp.status}) at ${endpoint}: ${errText.slice(0, 400)}`,
    );
    err.status = resp.status;
    err.body = errText;
    throw err;
  }

  const { content, reasoning, reasoningChars } = await readCompletionStreamDetailed(resp, {
    onReasoningChunk,
  });
  return { content, reasoning, reasoningChars };
}

export async function callLocalModel({
  cfg,
  messages,
  label = 'Local Model Call',
  promptSummary = '',
  attachedFiles = [],
  jsonMode = true,
  thinking = false,
  reasoningBudgetTokens,
  temperature = 0.35,
  maxTokens = 8192,
  verbose = false,
  transcriptPath = null,
}) {
  if (cfg.provider !== 'openai-api-compatible') {
    throw new Error(
      `Configured provider is "${cfg.provider}". Set provider to "openai-api-compatible" in ${cfg.configPath || '.video-explainer.json'}.`,
    );
  }
  if (!cfg.baseUrl || !cfg.model || String(cfg.model).startsWith('YOUR_')) {
    throw new Error(
      `Local model configuration is incomplete in ${cfg.configPath || '.video-explainer.json'}. Open it and set "baseUrl", "model", and "apiKey".`,
    );
  }

  const resolvedBudget = thinking
    ? Math.max(256, Number(reasoningBudgetTokens ?? cfg.reasoningBudgetTokens ?? 1500))
    : 0;
  const effectiveMaxTokens = thinking
    ? Math.min(maxTokens, resolvedBudget + 6500)
    : maxTokens;

  if (verbose) {
    const imgInfo = attachedFiles.length ? `, images=${attachedFiles.join(', ')}` : '';
    const budgetInfo = thinking ? `, budget=${resolvedBudget}` : '';
    process.stderr.write(
      `\n[Orchestrator -> ${cfg.model}] ${label} (thinking=${Boolean(thinking)}${budgetInfo}${imgInfo})\n`,
    );
    if (promptSummary) {
      process.stderr.write(`[Prompt] ${promptSummary}\n`);
    }
  }

  let reasoningStarted = false;
  const onReasoningChunk = verbose
    ? (chunk) => {
        if (!reasoningStarted) {
          process.stderr.write('[Local Model Reasoning]\n');
          reasoningStarted = true;
        }
        process.stderr.write(chunk);
      }
    : undefined;

  const primary = await requestCompletion({
    cfg,
    messages,
    useResponseFormat: jsonMode && !thinking,
    thinking,
    reasoningBudgetTokens: resolvedBudget,
    temperature,
    maxTokens: effectiveMaxTokens,
    onReasoningChunk,
  });

  if (verbose && reasoningStarted) {
    process.stderr.write('\n');
  }

  let finalContent = primary.content;
  let finalReasoning = primary.reasoning;
  let finalReasoningChars = primary.reasoningChars;
  let parsed = null;

  if (!finalContent && thinking) {
    if (verbose) {
      process.stderr.write(
        '[Orchestrator -> Local Model] Thinking budget exhausted before final output; retrying with thinking=false...\n',
      );
    }
    const reasoningTail = finalReasoning.slice(-2500).trim();
    const retryMessages = reasoningTail
      ? [
          ...messages,
          {
            role: 'user',
            content: `Based on your prior analysis:\n${reasoningTail}\n\nOutput ONLY the final valid JSON object now.`,
          },
        ]
      : messages;
    const fallbackResp = await requestCompletion({
      cfg,
      messages: retryMessages,
      useResponseFormat: jsonMode,
      thinking: false,
      temperature,
      maxTokens: 8192,
    });
    finalContent = fallbackResp.content;
    finalReasoning = [finalReasoning, fallbackResp.reasoning].filter(Boolean).join('\n');
    finalReasoningChars += fallbackResp.reasoningChars;
  }

  if (!finalContent) {
    throw new Error('Model response contained no message content.');
  }

  if (jsonMode) {
    try {
      parsed = extractJsonObject(finalContent);
    } catch {
      if (verbose) {
        process.stderr.write('[Orchestrator -> Local Model] Repairing malformed JSON response...\n');
      }
      const repair = await requestCompletion({
        cfg,
        messages: [
          {
            role: 'system',
            content:
              'Convert or repair the provided model output into a single strictly valid JSON object preserving all intended fields. Output JSON only. If there is a "files" field, it MUST be a JSON object mapping relative file paths to full file content strings (e.g. {"files": {"World.tsx": "..."}}), NEVER an array.',
          },
          {
            role: 'user',
            content: finalContent.slice(0, 14000),
          },
        ],
        useResponseFormat: true,
        thinking: false,
        temperature: 0,
        maxTokens: 8192,
      });
      finalContent = repair.content;
      finalReasoning = [finalReasoning, repair.reasoning].filter(Boolean).join('\n');
      finalReasoningChars += repair.reasoningChars;
      parsed = extractJsonObject(repair.content);
    }
  }

  if (verbose) {
    const fileKeys = parsed?.files ? Object.keys(parsed.files).join(', ') : '';
    const details = [
      `reasoningChars=${finalReasoningChars}`,
      `contentChars=${finalContent.length}`,
      parsed?.summary ? `summary="${String(parsed.summary).slice(0, 180)}"` : '',
      Array.isArray(parsed?.issues) ? `issues=${parsed.issues.length}` : '',
      fileKeys ? `files=[${fileKeys}]` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    process.stderr.write(`[Local Model Output] ${details}\n`);
  }

  appendTranscriptTurn({
    transcriptPath,
    model: cfg.model,
    label,
    thinking,
    attachedFiles,
    promptSummary,
    reasoning: finalReasoning,
    content: finalContent,
    parsed,
  });

  return {
    content: finalContent,
    parsed,
    reasoning: finalReasoning,
    reasoningChars: finalReasoningChars,
  };
}
