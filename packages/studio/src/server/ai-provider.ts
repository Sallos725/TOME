import { spawn } from 'node:child_process';
import { createSign } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import path from 'node:path';
import {
  parseCustomBodyJson,
  type AiStoredConfig,
  type CustomEndpointFormat,
  type LocalCliPreset,
  type SystemPromptMode,
  type VertexServiceAccount,
} from './ai-config.js';
import { TOME_BUILTIN_RISUAI_SPEC } from './risuai-spec.js';

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ProposedFileEdit {
  path: string;
  content: string;
}

export interface AiChatCompletionResult {
  replyText: string;
  proposedEdits: ProposedFileEdit[];
  model: string;
}

export interface SystemPromptOptions {
  customSystemPrompt?: string;
  systemPromptMode?: SystemPromptMode;
  includeEditProtocol?: boolean;
  includeBuiltInRisuSpec?: boolean;
  bundledRefsMarkdown?: string;
}

export const DEFAULT_AUTHORING_PERSONA = [
  'You are TOME AI Authoring Assistant helping build and refine a Git-native RisuAI character card / lorebook / module repository.',
  'Follow every rule in the provided AGENTS.md, skills.md, ADRs, and World SSOT documents.',
  'Respond in Korean unless the user asks in another language.',
].join('\n');

export const TOME_EDIT_PROTOCOL_INSTRUCTIONS = [
  'CRITICAL EDIT PROTOCOL:',
  'When proposing file modifications or new files, ALWAYS explain what you changed concisely and then output each proposed file using this exact delimiter format (with the complete updated file content inside):',
  '<<<TOME_EDIT path="relative/path/to/file.md">>>',
  '...complete file content...',
  '<<<END_TOME_EDIT>>>',
  '',
  'Rules for edits:',
  '- Never include API keys or secrets.',
  '- Keep edits minimal and preserve unrelated blocks/comments/formatting.',
  '- Follow RisuAI CBS ({{#when}}...{{/when}}), lorebook decorators (@@ at top of body), and JS RegExp (`flag` singular) rules strictly.',
].join('\n');

/**
 * Parses structured file edit blocks emitted by the AI assistant:
 * <<<TOME_EDIT path="bot/Style.css">>>
 * ...full file content...
 * <<<END_TOME_EDIT>>>
 */
export function parseProposedEdits(replyText: string): ProposedFileEdit[] {
  const edits: ProposedFileEdit[] = [];
  const regex =
    /<<<TOME_EDIT\s+path="([^"]+)"\s*>>>\r?\n([\s\S]*?)\r?\n<<<END_TOME_EDIT>>>/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(replyText)) !== null) {
    const relPath = m[1]!.trim();
    const content = m[2]!;
    if (relPath.length > 0) {
      edits.push({ path: relPath, content });
    }
  }
  return edits;
}

export function buildAuthoringSystemPrompt(
  contextMarkdown: string,
  options: SystemPromptOptions = {},
): string {
  const custom = options.customSystemPrompt?.trim() ?? '';
  const mode: SystemPromptMode = options.systemPromptMode ?? 'append';
  const includeEditProtocol = options.includeEditProtocol ?? true;
  const includeBuiltInRisuSpec = options.includeBuiltInRisuSpec ?? true;
  const bundledRefs = options.bundledRefsMarkdown?.trim() ?? '';

  if (mode === 'full-raw' && custom.length > 0) {
    let resolved = custom;
    if (resolved.includes('{{RISUAI_SPEC}}')) {
      const specParts = [
        ...(includeBuiltInRisuSpec ? [TOME_BUILTIN_RISUAI_SPEC] : []),
        ...(bundledRefs ? [bundledRefs] : []),
      ];
      resolved = resolved.split('{{RISUAI_SPEC}}').join(specParts.join('\n\n'));
    }
    if (resolved.includes('{{WORKSPACE_CONTEXT}}')) {
      resolved = resolved.split('{{WORKSPACE_CONTEXT}}').join(contextMarkdown);
    }
    return resolved;
  }

  const sections: string[] = [];

  if (mode === 'replace' && custom.length > 0) {
    sections.push(custom);
  } else if (mode === 'prepend') {
    if (custom.length > 0) {
      sections.push(custom);
    }
    sections.push(DEFAULT_AUTHORING_PERSONA);
  } else {
    sections.push(DEFAULT_AUTHORING_PERSONA);
    if (custom.length > 0) {
      sections.push(`=== USER CUSTOM INSTRUCTIONS ===\n${custom}`);
    }
  }

  if (includeBuiltInRisuSpec) {
    sections.push(`=== BUILT-IN RISUAI CORE REFERENCE ===\n${TOME_BUILTIN_RISUAI_SPEC}`);
  }

  if (bundledRefs.length > 0) {
    sections.push(`=== RISU-DEVKIT DEEP REFERENCES ===\n${bundledRefs}`);
  }

  if (includeEditProtocol) {
    sections.push(TOME_EDIT_PROTOCOL_INSTRUCTIONS);
  }

  if (contextMarkdown.trim().length > 0) {
    sections.push(`=== WORKSPACE CONTEXT ===\n${contextMarkdown}`);
  }

  return sections.join('\n\n');
}

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Builds an RS256 OAuth2 JWT assertion for Google Cloud Service Account authentication.
 * Uses Node.js built-in node:crypto (zero external SDK dependencies).
 */
export function buildVertexJwtAssertion(
  sa: VertexServiceAccount,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const tokenUri = sa.token_uri?.trim() || 'https://oauth2.googleapis.com/token';
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    ...(sa.private_key_id ? { kid: sa.private_key_id } : {}),
  };
  const payload = {
    iss: sa.client_email,
    sub: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(sa.private_key);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

const vertexTokenCache = new Map<string, { token: string; expiresAtMs: number }>();

async function getVertexAccessToken(sa: VertexServiceAccount): Promise<string> {
  const cacheKey = `${sa.client_email}:${sa.private_key_id ?? ''}`;
  const cached = vertexTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - 60_000 > Date.now()) {
    return cached.token;
  }

  const assertion = buildVertexJwtAssertion(sa);
  const tokenUri = sa.token_uri?.trim() || 'https://oauth2.googleapis.com/token';
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const resp = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Vertex AI OAuth2 token error (${resp.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Vertex AI OAuth2 response did not contain access_token');
  }

  const ttlSec = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
  vertexTokenCache.set(cacheKey, {
    token: data.access_token,
    expiresAtMs: Date.now() + ttlSec * 1000,
  });
  return data.access_token;
}

export function resolveVertexEndpointUrl(cfg: AiStoredConfig): {
  url: string;
  style: 'gemini' | 'anthropic';
} {
  const projectId = (cfg.vertexProjectId || cfg.vertexServiceAccount?.project_id || '').trim();
  const location = (cfg.vertexLocation || 'us-central1').trim();
  const model = cfg.model.trim();
  const isClaude = model.toLowerCase().startsWith('claude');
  const publisher = isClaude ? 'anthropic' : 'google';
  const action = isClaude ? 'rawPredict' : 'generateContent';
  const style: 'gemini' | 'anthropic' = isClaude ? 'anthropic' : 'gemini';

  const modelPath = encodeURIComponent(model).replace(/%40/g, '@');
  const customBase = cfg.baseUrl.trim().replace(/\/+$/, '');
  if (customBase) {
    // Allow full endpoint URL override OR Vertex API host/v1 prefix override
    if (customBase.includes(':generateContent') || customBase.includes(':rawPredict')) {
      return { url: customBase, style };
    }
    if (!projectId) {
      throw new Error('Vertex AI Project ID is required');
    }
    return {
      url: `${customBase}/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/${publisher}/models/${modelPath}:${action}`,
      style,
    };
  }

  if (!projectId) {
    throw new Error('Vertex AI Project ID is required (auto-filled when uploading Service Account JSON)');
  }

  const host =
    location === 'global'
      ? 'https://aiplatform.googleapis.com'
      : `https://${location}-aiplatform.googleapis.com`;

  return {
    url: `${host}/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/${publisher}/models/${modelPath}:${action}`,
    style,
  };
}

const FORBIDDEN_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Recursively deep-merges custom JSON body overrides into a provider request payload.
 * Plain objects merge recursively; arrays and primitives override; prototype keys are ignored.
 */
export function deepMergeJson(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, val] of Object.entries(override)) {
    if (FORBIDDEN_MERGE_KEYS.has(key)) continue;
    if (isPlainObject(val) && isPlainObject(out[key])) {
      out[key] = deepMergeJson(out[key] as Record<string, unknown>, val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

async function callOpenAiFormat(
  endpointUrl: string,
  headers: Record<string, string>,
  cfg: AiStoredConfig,
  systemPrompt: string,
  messages: AiChatMessage[],
  label: string,
  customBody: Record<string, unknown>,
  postHistoryPrompt = '',
): Promise<AiChatCompletionResult> {
  const apiMessages: Array<{ role: string; content: string }> = [
    { role: 'system', content: systemPrompt },
    ...messages.map((m) => ({ role: m.role, content: m.content })),
  ];
  if (postHistoryPrompt.trim()) {
    apiMessages.push({ role: 'system', content: postHistoryPrompt.trim() });
  }
  const baseBody: Record<string, unknown> = {
    model: cfg.model,
    temperature: cfg.temperature,
    messages: apiMessages,
  };
  const finalBody = deepMergeJson(baseBody, customBody);

  const resp = await fetch(endpointUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(finalBody),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${label} error (${resp.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await resp.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
  };
  const replyText = data.choices?.[0]?.message?.content ?? '';
  return {
    replyText,
    proposedEdits: parseProposedEdits(replyText),
    model: data.model ?? cfg.model,
  };
}

async function callAnthropicFormat(
  endpointUrl: string,
  headers: Record<string, string>,
  cfg: AiStoredConfig,
  systemPrompt: string,
  messages: AiChatMessage[],
  label: string,
  customBody: Record<string, unknown>,
  extraBody: Record<string, unknown> = {},
  postHistoryPrompt = '',
): Promise<AiChatCompletionResult> {
  const apiMessages = messages.map((m) => ({ role: m.role, content: m.content }));
  const trimmedPost = postHistoryPrompt.trim();
  if (trimmedPost) {
    const last = apiMessages[apiMessages.length - 1];
    if (last && last.role === 'user') {
      last.content = `${last.content}\n\n[POST-HISTORY INSTRUCTIONS]\n${trimmedPost}`;
    } else {
      apiMessages.push({
        role: 'user',
        content: `[POST-HISTORY INSTRUCTIONS]\n${trimmedPost}`,
      });
    }
  }
  const baseBody: Record<string, unknown> = {
    max_tokens: 4096,
    temperature: cfg.temperature,
    system: systemPrompt,
    messages: apiMessages,
    ...extraBody,
  };
  if (!('anthropic_version' in extraBody)) {
    baseBody.model = cfg.model;
  }
  const finalBody = deepMergeJson(baseBody, customBody);

  const resp = await fetch(endpointUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(finalBody),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${label} error (${resp.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await resp.json()) as {
    model?: string;
    content?: Array<{ type?: string; text?: string }>;
  };
  const replyText = (data.content ?? [])
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text!)
    .join('\n');

  return {
    replyText,
    proposedEdits: parseProposedEdits(replyText),
    model: data.model ?? cfg.model,
  };
}

async function callGeminiFormat(
  endpointUrl: string,
  headers: Record<string, string>,
  cfg: AiStoredConfig,
  systemPrompt: string,
  messages: AiChatMessage[],
  label: string,
  customBody: Record<string, unknown>,
  postHistoryPrompt = '',
): Promise<AiChatCompletionResult> {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const trimmedPost = postHistoryPrompt.trim();
  if (trimmedPost) {
    const last = contents[contents.length - 1];
    if (last && last.role === 'user') {
      last.parts.push({ text: `\n\n[POST-HISTORY INSTRUCTIONS]\n${trimmedPost}` });
    } else {
      contents.push({
        role: 'user',
        parts: [{ text: `[POST-HISTORY INSTRUCTIONS]\n${trimmedPost}` }],
      });
    }
  }
  const baseBody: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    generationConfig: {
      temperature: cfg.temperature,
    },
    contents,
  };
  const finalBody = deepMergeJson(baseBody, customBody);

  const resp = await fetch(endpointUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(finalBody),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${label} error (${resp.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const replyText = (data.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('\n');

  return {
    replyText,
    proposedEdits: parseProposedEdits(replyText),
    model: cfg.model,
  };
}

export interface AiRuntimeContext {
  cwd?: string;
  postHistoryPrompt?: string;
}

export interface DetectedAgentCli {
  preset: Exclude<LocalCliPreset, 'custom'>;
  command: string;
  installed: boolean;
  resolvedPath: string;
}

/** Safe quote-aware CLI argument splitter (no shell execution). */
export function parseCliArgString(raw: string): string[] {
  const args: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < raw.length) {
        cur += raw[++i]!;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) args.push(cur);
  return args;
}

export function buildLocalCliInvocation(cfg: AiStoredConfig): {
  command: string;
  args: string[];
} {
  const preset = cfg.cliPreset ?? 'agy';
  const command = (cfg.cliCommand || (preset === 'custom' ? '' : preset)).trim();
  if (!command) {
    throw new Error('Local CLI command is required');
  }
  const extra = parseCliArgString(cfg.cliArgs ?? '');
  const model = cfg.model.trim();
  const isDirect = cfg.cliMode === 'direct-edit';

  switch (preset) {
    case 'agy':
      return {
        command,
        args: [
          '-p',
          '--output-format',
          'text',
          '--mode',
          isDirect ? 'accept-edits' : 'plan',
          ...(model ? ['--model', model] : []),
          ...extra,
        ],
      };
    case 'claude':
      return {
        command,
        args: [
          '-p',
          '--output-format',
          'text',
          '--permission-mode',
          isDirect ? 'acceptEdits' : 'plan',
          ...(model ? ['--model', model] : []),
          ...extra,
        ],
      };
    case 'codex':
      return {
        command,
        args: [
          'exec',
          ...(isDirect ? ['--full-auto'] : ['--sandbox', 'read-only']),
          ...(model ? ['--model', model] : []),
          ...extra,
          '-',
        ],
      };
    case 'gemini':
      return {
        command,
        args: [
          '-p',
          '',
          '-o',
          'text',
          '--approval-mode',
          isDirect ? 'auto_edit' : 'plan',
          ...(model ? ['-m', model] : []),
          ...extra,
        ],
      };
    case 'custom':
    default:
      return {
        command,
        args: extra,
      };
  }
}

async function resolveExecutableOnPath(cmd: string): Promise<string> {
  const pathEnv = process.env.PATH ?? '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean)
      : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, `${cmd}${ext}`);
      try {
        await access(full, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
        return full;
      } catch {
        // continue scanning PATH
      }
    }
  }
  return '';
}

export async function detectInstalledAgentClis(): Promise<DetectedAgentCli[]> {
  const presets: Array<Exclude<LocalCliPreset, 'custom'>> = ['agy', 'claude', 'codex', 'gemini'];
  return Promise.all(
    presets.map(async (preset) => {
      const resolvedPath = await resolveExecutableOnPath(preset);
      return {
        preset,
        command: preset,
        installed: resolvedPath.length > 0,
        resolvedPath,
      };
    }),
  );
}

function formatLocalCliStdinPrompt(
  systemPrompt: string,
  messages: AiChatMessage[],
  postHistoryPrompt = '',
): string {
  const transcript = messages
    .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}:\n${m.content}`)
    .join('\n\n');
  const sections = [
    '=== SYSTEM INSTRUCTIONS ===',
    systemPrompt,
    '',
    '=== CONVERSATION ===',
    transcript,
  ];
  if (postHistoryPrompt.trim()) {
    sections.push('', '=== POST-HISTORY INSTRUCTIONS ===', postHistoryPrompt.trim());
  }
  return sections.join('\n');
}

async function callLocalCliProvider(
  cfg: AiStoredConfig,
  systemPrompt: string,
  messages: AiChatMessage[],
  runtime?: AiRuntimeContext,
): Promise<AiChatCompletionResult> {
  const { command, args } = buildLocalCliInvocation(cfg);
  const postPrompt = runtime?.postHistoryPrompt ?? cfg.postHistoryPrompt ?? '';
  const stdinText = formatLocalCliStdinPrompt(systemPrompt, messages, postPrompt);
  const timeoutMs = Math.max(10, Math.min(600, cfg.cliTimeoutSec || 180)) * 1000;
  const maxBytes = 4 * 1024 * 1024;

  const { stdout, stderr, exitCode, timedOut } = await new Promise<{
    stdout: string;
    stderr: string;
    exitCode: number | null;
    timedOut: boolean;
  }>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: runtime?.cwd,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let outLen = 0;
    let errLen = 0;
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let timedOutFlag = false;

    const timer = setTimeout(() => {
      timedOutFlag = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (outLen < maxBytes) {
        outChunks.push(chunk);
        outLen += chunk.length;
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (errLen < maxBytes) {
        errChunks.push(chunk);
        errLen += chunk.length;
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to spawn local CLI "${command}": ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        exitCode: code,
        timedOut: timedOutFlag,
      });
    });

    child.stdin.on('error', () => {
      // Ignore EPIPE if CLI exits early before reading all stdin
    });
    child.stdin.end(stdinText, 'utf8');
  });

  if (timedOut) {
    throw new Error(`Local CLI "${command}" timed out after ${Math.round(timeoutMs / 1000)}s`);
  }
  if (exitCode !== 0) {
    const detail = (stderr || stdout).trim().slice(0, 400);
    throw new Error(`Local CLI "${command}" exited with code ${exitCode}: ${detail}`);
  }

  const replyText = stdout.trim();
  return {
    replyText,
    proposedEdits: parseProposedEdits(replyText),
    model: cfg.model.trim() ? `${command}:${cfg.model.trim()}` : `${command} (${cfg.cliPreset})`,
  };
}

export async function callAiProvider(
  cfg: AiStoredConfig,
  systemPrompt: string,
  messages: AiChatMessage[],
  runtime?: AiRuntimeContext,
): Promise<AiChatCompletionResult> {
  if (cfg.provider === 'local-cli') {
    return callLocalCliProvider(cfg, systemPrompt, messages, runtime);
  }

  const baseUrl = cfg.baseUrl.replace(/\/+$/, '');
  const customBody = parseCustomBodyJson(cfg.customBodyJson ?? '');
  const postPrompt = runtime?.postHistoryPrompt ?? cfg.postHistoryPrompt ?? '';

  if (cfg.provider === 'openai-compatible') {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cfg.apiKey.trim()) {
      headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
    }
    return callOpenAiFormat(
      `${baseUrl}/chat/completions`,
      headers,
      cfg,
      systemPrompt,
      messages,
      'OpenAI-compatible API',
      customBody,
      postPrompt,
    );
  }

  if (cfg.provider === 'anthropic') {
    if (!cfg.apiKey.trim()) {
      throw new Error('Anthropic API key is required');
    }
    return callAnthropicFormat(
      `${baseUrl}/messages`,
      {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey.trim(),
        'anthropic-version': '2023-06-01',
      },
      cfg,
      systemPrompt,
      messages,
      'Anthropic API',
      customBody,
      {},
      postPrompt,
    );
  }

  if (cfg.provider === 'gemini') {
    if (!cfg.apiKey.trim()) {
      throw new Error('Gemini API key is required');
    }
    const url = `${baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey.trim())}`;
    return callGeminiFormat(
      url,
      { 'Content-Type': 'application/json' },
      cfg,
      systemPrompt,
      messages,
      'Gemini API',
      customBody,
      postPrompt,
    );
  }

  if (cfg.provider === 'custom-endpoint') {
    const endpointUrl = cfg.baseUrl.trim();
    if (!endpointUrl) {
      throw new Error('Custom Endpoint URL is required');
    }
    const fmt: CustomEndpointFormat = cfg.customEndpointFormat ?? 'openai';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...cfg.customHeaders,
    };
    const key = cfg.apiKey.trim();
    if (fmt === 'anthropic') {
      if (key && !headers['x-api-key'] && !headers.Authorization) {
        headers['x-api-key'] = key;
      }
      if (!headers['anthropic-version']) {
        headers['anthropic-version'] = '2023-06-01';
      }
      return callAnthropicFormat(
        endpointUrl,
        headers,
        cfg,
        systemPrompt,
        messages,
        'Custom Endpoint (Anthropic)',
        customBody,
        {},
        postPrompt,
      );
    }
    if (fmt === 'gemini') {
      let targetUrl = endpointUrl;
      if (key && !headers['x-goog-api-key'] && !headers.Authorization && !targetUrl.includes('key=')) {
        const sep = targetUrl.includes('?') ? '&' : '?';
        targetUrl = `${targetUrl}${sep}key=${encodeURIComponent(key)}`;
      }
      return callGeminiFormat(
        targetUrl,
        headers,
        cfg,
        systemPrompt,
        messages,
        'Custom Endpoint (Gemini)',
        customBody,
        postPrompt,
      );
    }
    if (key && !headers.Authorization) {
      headers.Authorization = `Bearer ${key}`;
    }
    return callOpenAiFormat(
      endpointUrl,
      headers,
      cfg,
      systemPrompt,
      messages,
      'Custom Endpoint (OpenAI)',
      customBody,
      postPrompt,
    );
  }

  // Google Cloud Vertex AI
  const { url: resolvedUrl, style } = resolveVertexEndpointUrl(cfg);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...cfg.customHeaders,
  };
  let targetUrl = resolvedUrl;

  if (cfg.vertexAuthMode === 'service-account') {
    if (!cfg.vertexServiceAccount) {
      throw new Error('Vertex AI Service Account JSON is required');
    }
    const accessToken = await getVertexAccessToken(cfg.vertexServiceAccount);
    headers.Authorization = `Bearer ${accessToken}`;
  } else {
    const key = cfg.apiKey.trim();
    if (!key) {
      throw new Error('Vertex AI API key or OAuth access token is required');
    }
    // Google OAuth2 bearer tokens start with "ya29." (or user explicitly prefixed "Bearer ")
    if (key.startsWith('Bearer ')) {
      headers.Authorization = key;
    } else if (key.startsWith('ya29.')) {
      headers.Authorization = `Bearer ${key}`;
    } else {
      const sep = targetUrl.includes('?') ? '&' : '?';
      targetUrl = `${targetUrl}${sep}key=${encodeURIComponent(key)}`;
    }
  }

  if (style === 'anthropic') {
    return callAnthropicFormat(
      targetUrl,
      headers,
      cfg,
      systemPrompt,
      messages,
      'Vertex AI (Claude)',
      customBody,
      { anthropic_version: 'vertex-2023-10-16' },
      postPrompt,
    );
  }

  return callGeminiFormat(
    targetUrl,
    headers,
    cfg,
    systemPrompt,
    messages,
    'Vertex AI (Gemini)',
    customBody,
    postPrompt,
  );
}

export async function testAiConnection(
  cfg: AiStoredConfig,
  runtime?: AiRuntimeContext,
): Promise<{ ok: boolean; model: string; latencyMs: number; message: string }> {
  const start = Date.now();
  const res = await callAiProvider(
    cfg,
    'Reply with exactly OK.',
    [{ role: 'user', content: 'ping' }],
    runtime,
  );
  return {
    ok: true,
    model: res.model,
    latencyMs: Date.now() - start,
    message: res.replyText.trim().slice(0, 80) || 'OK',
  };
}
