import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeTokenizerKind, type TokenizerKind } from '@tome/core';
import {
  estimateApproxTokens,
  listBundledRisuReferences,
  normalizeSelectedRisuRefs,
  TOME_BUILTIN_RISUAI_SPEC,
  type BundledRisuReferenceInfo,
} from './risuai-spec.js';

export type AiProviderKind =
  | 'openai-compatible'
  | 'anthropic'
  | 'gemini'
  | 'custom-endpoint'
  | 'vertex-ai'
  | 'local-cli';

export type CustomEndpointFormat = 'openai' | 'anthropic' | 'gemini';
export type SystemPromptMode = 'append' | 'prepend' | 'replace' | 'full-raw';
export type VertexAuthMode = 'service-account' | 'api-key';
export type LocalCliPreset = 'agy' | 'claude' | 'codex' | 'gemini' | 'custom';
export type LocalCliMode = 'propose-only' | 'direct-edit';

export interface VertexServiceAccount {
  type?: string;
  project_id: string;
  private_key_id?: string;
  private_key: string;
  client_email: string;
  token_uri?: string;
}

export interface AiStoredConfig {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  customSystemPrompt: string;
  systemPromptMode: SystemPromptMode;
  includeEditProtocol: boolean;
  includeBuiltInRisuSpec: boolean;
  selectedRisuRefs: string[];
  postHistoryPrompt: string;
  customEndpointFormat: CustomEndpointFormat;
  customHeaders: Record<string, string>;
  customBodyJson: string;
  vertexProjectId: string;
  vertexLocation: string;
  vertexAuthMode: VertexAuthMode;
  vertexServiceAccount: VertexServiceAccount | null;
  cliPreset: LocalCliPreset;
  cliCommand: string;
  cliArgs: string;
  cliMode: LocalCliMode;
  cliTimeoutSec: number;
  tokenizer: TokenizerKind;
}

export interface AiPublicConfig {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  hasCredentials: boolean;
  temperature: number;
  customSystemPrompt: string;
  systemPromptMode: SystemPromptMode;
  includeEditProtocol: boolean;
  includeBuiltInRisuSpec: boolean;
  selectedRisuRefs: string[];
  bundledRisuRefs: BundledRisuReferenceInfo[];
  postHistoryPrompt: string;
  defaultFullSystemPromptTemplate: string;
  builtInRisuSpecText: string;
  builtInRisuSpecTokens: number;
  customEndpointFormat: CustomEndpointFormat;
  customHeaderKeys: string[];
  customBodyJson: string;
  vertexProjectId: string;
  vertexLocation: string;
  vertexAuthMode: VertexAuthMode;
  hasVertexServiceAccount: boolean;
  vertexClientEmail: string;
  cliPreset: LocalCliPreset;
  cliCommand: string;
  cliArgs: string;
  cliMode: LocalCliMode;
  cliTimeoutSec: number;
  tokenizer: TokenizerKind;
  configPath: string;
}

export interface AiConfigUpdateInput {
  provider?: AiProviderKind;
  baseUrl?: string;
  model?: string;
  /** Omit or pass empty string to keep existing stored key unless clearApiKey is true */
  apiKey?: string;
  clearApiKey?: boolean;
  temperature?: number;
  customSystemPrompt?: string;
  systemPromptMode?: SystemPromptMode;
  includeEditProtocol?: boolean;
  includeBuiltInRisuSpec?: boolean;
  selectedRisuRefs?: string[];
  postHistoryPrompt?: string;
  customEndpointFormat?: CustomEndpointFormat;
  /** Pass headers map to replace stored custom headers, or clearCustomHeaders: true */
  customHeaders?: Record<string, string>;
  clearCustomHeaders?: boolean;
  /** Optional JSON object string deep-merged into provider request body */
  customBodyJson?: string;
  vertexProjectId?: string;
  vertexLocation?: string;
  vertexAuthMode?: VertexAuthMode;
  /** Raw JSON string of Google Cloud Service Account key file */
  vertexServiceAccountJson?: string;
  clearVertexServiceAccount?: boolean;
  cliPreset?: LocalCliPreset;
  cliCommand?: string;
  cliArgs?: string;
  cliMode?: LocalCliMode;
  cliTimeoutSec?: number;
  tokenizer?: TokenizerKind;
}

export const DEFAULT_BASE_URLS: Record<AiProviderKind, string> = {
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  'custom-endpoint': 'https://your-endpoint.example.com/v1/chat/completions',
  'vertex-ai': '',
  'local-cli': '',
};

export const DEFAULT_MODELS: Record<AiProviderKind, string> = {
  'openai-compatible': 'gpt-4o',
  anthropic: 'claude-3-7-sonnet-latest',
  gemini: 'gemini-2.5-pro',
  'custom-endpoint': 'gpt-4o',
  'vertex-ai': 'gemini-2.5-pro',
  'local-cli': '',
};

const VALID_PROVIDERS = new Set<AiProviderKind>([
  'openai-compatible',
  'anthropic',
  'gemini',
  'custom-endpoint',
  'vertex-ai',
  'local-cli',
]);

function normalizeCliPreset(v: unknown, fallback: LocalCliPreset = 'agy'): LocalCliPreset {
  return v === 'agy' || v === 'claude' || v === 'codex' || v === 'gemini' || v === 'custom'
    ? v
    : fallback;
}

function normalizeCliMode(v: unknown, fallback: LocalCliMode = 'propose-only'): LocalCliMode {
  return v === 'propose-only' || v === 'direct-edit' ? v : fallback;
}

function normalizeProvider(v: unknown, fallback: AiProviderKind = 'openai-compatible'): AiProviderKind {
  return typeof v === 'string' && VALID_PROVIDERS.has(v as AiProviderKind)
    ? (v as AiProviderKind)
    : fallback;
}

function normalizeEndpointFormat(
  v: unknown,
  fallback: CustomEndpointFormat = 'openai',
): CustomEndpointFormat {
  return v === 'openai' || v === 'anthropic' || v === 'gemini' ? v : fallback;
}

function normalizePromptMode(v: unknown, fallback: SystemPromptMode = 'append'): SystemPromptMode {
  return v === 'append' || v === 'prepend' || v === 'replace' || v === 'full-raw' ? v : fallback;
}

export const DEFAULT_FULL_SYSTEM_PROMPT_TEMPLATE = [
  'You are TOME AI Authoring Assistant helping build and refine a Git-native RisuAI character card / lorebook / module repository.',
  'Follow every rule in the provided AGENTS.md, skills.md, ADRs, and World SSOT documents.',
  'Respond in Korean unless the user asks in another language.',
  '',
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
  '',
  '=== WORKSPACE CONTEXT ===',
  '{{WORKSPACE_CONTEXT}}',
].join('\n');

function normalizeVertexAuthMode(
  v: unknown,
  fallback: VertexAuthMode = 'service-account',
): VertexAuthMode {
  return v === 'service-account' || v === 'api-key' ? v : fallback;
}

export function parseVertexServiceAccountJson(raw: string): VertexServiceAccount {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid Service Account JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Service Account JSON must be a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  const projectId = typeof obj.project_id === 'string' ? obj.project_id.trim() : '';
  const clientEmail = typeof obj.client_email === 'string' ? obj.client_email.trim() : '';
  const privateKey = typeof obj.private_key === 'string' ? obj.private_key.trim() : '';
  const tokenUri = typeof obj.token_uri === 'string' && obj.token_uri.trim()
    ? obj.token_uri.trim()
    : 'https://oauth2.googleapis.com/token';

  if (!projectId) {
    throw new Error('Service Account JSON is missing required field "project_id"');
  }
  if (!clientEmail) {
    throw new Error('Service Account JSON is missing required field "client_email"');
  }
  if (!privateKey || !privateKey.includes('PRIVATE KEY')) {
    throw new Error('Service Account JSON is missing a valid PEM "private_key"');
  }

  return {
    type: typeof obj.type === 'string' ? obj.type : 'service_account',
    project_id: projectId,
    ...(typeof obj.private_key_id === 'string' ? { private_key_id: obj.private_key_id } : {}),
    private_key: privateKey,
    client_email: clientEmail,
    token_uri: tokenUri,
  };
}

export function parseCustomBodyJson(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid Custom JSON Body: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Custom JSON Body must be a JSON object ({ ... })');
  }
  return parsed as Record<string, unknown>;
}

function sanitizeHeaders(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || /[\r\n:]/.test(key)) continue;
    if (typeof v === 'string') {
      const val = v.replace(/[\r\n]/g, '').trim();
      if (val) out[key] = val;
    }
  }
  return out;
}

export function getLocalTomeConfigDir(): string {
  const override = process.env.TOME_CONFIG_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.tome');
}

export function getAiConfigFilePath(): string {
  return path.join(getLocalTomeConfigDir(), 'ai-config.json');
}

function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '****';
  return `••••${trimmed.slice(-4)}`;
}

export async function loadAiStoredConfig(): Promise<AiStoredConfig> {
  const filePath = getAiConfigFilePath();
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AiStoredConfig>;
    const provider = normalizeProvider(parsed.provider, 'openai-compatible');
    const sa =
      parsed.vertexServiceAccount &&
      typeof parsed.vertexServiceAccount === 'object' &&
      typeof parsed.vertexServiceAccount.client_email === 'string' &&
      typeof parsed.vertexServiceAccount.private_key === 'string' &&
      typeof parsed.vertexServiceAccount.project_id === 'string'
        ? parsed.vertexServiceAccount
        : null;

    return {
      provider,
      baseUrl:
        typeof parsed.baseUrl === 'string'
          ? parsed.baseUrl.trim() || DEFAULT_BASE_URLS[provider]
          : DEFAULT_BASE_URLS[provider],
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_MODELS[provider],
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      temperature:
        typeof parsed.temperature === 'number' &&
        Number.isFinite(parsed.temperature) &&
        parsed.temperature >= 0 &&
        parsed.temperature <= 2
          ? parsed.temperature
          : 0.4,
      customSystemPrompt:
        typeof parsed.customSystemPrompt === 'string' ? parsed.customSystemPrompt : '',
      systemPromptMode: normalizePromptMode(parsed.systemPromptMode, 'append'),
      includeEditProtocol:
        typeof parsed.includeEditProtocol === 'boolean' ? parsed.includeEditProtocol : true,
      includeBuiltInRisuSpec:
        typeof parsed.includeBuiltInRisuSpec === 'boolean' ? parsed.includeBuiltInRisuSpec : true,
      selectedRisuRefs: normalizeSelectedRisuRefs(parsed.selectedRisuRefs),
      postHistoryPrompt:
        typeof parsed.postHistoryPrompt === 'string' ? parsed.postHistoryPrompt : '',
      customEndpointFormat: normalizeEndpointFormat(parsed.customEndpointFormat, 'openai'),
      customHeaders: sanitizeHeaders(parsed.customHeaders),
      customBodyJson: typeof parsed.customBodyJson === 'string' ? parsed.customBodyJson : '',
      vertexProjectId:
        typeof parsed.vertexProjectId === 'string' && parsed.vertexProjectId.trim()
          ? parsed.vertexProjectId.trim()
          : sa?.project_id ?? '',
      vertexLocation:
        typeof parsed.vertexLocation === 'string' && parsed.vertexLocation.trim()
          ? parsed.vertexLocation.trim()
          : 'us-central1',
      vertexAuthMode: normalizeVertexAuthMode(parsed.vertexAuthMode, 'service-account'),
      vertexServiceAccount: sa,
      cliPreset: normalizeCliPreset(parsed.cliPreset, 'agy'),
      cliCommand:
        typeof parsed.cliCommand === 'string' && parsed.cliCommand.trim()
          ? parsed.cliCommand.trim()
          : normalizeCliPreset(parsed.cliPreset, 'agy') === 'custom'
            ? ''
            : normalizeCliPreset(parsed.cliPreset, 'agy'),
      cliArgs: typeof parsed.cliArgs === 'string' ? parsed.cliArgs : '',
      cliMode: normalizeCliMode(parsed.cliMode, 'propose-only'),
      cliTimeoutSec:
        typeof parsed.cliTimeoutSec === 'number' &&
        Number.isFinite(parsed.cliTimeoutSec) &&
        parsed.cliTimeoutSec >= 10 &&
        parsed.cliTimeoutSec <= 600
          ? Math.round(parsed.cliTimeoutSec)
          : 180,
      tokenizer: normalizeTokenizerKind(parsed.tokenizer),
    };
  } catch {
    return {
      provider: 'openai-compatible',
      baseUrl: DEFAULT_BASE_URLS['openai-compatible'],
      model: DEFAULT_MODELS['openai-compatible'],
      apiKey: process.env.OPENAI_API_KEY ?? '',
      temperature: 0.4,
      customSystemPrompt: '',
      systemPromptMode: 'append',
      includeEditProtocol: true,
      includeBuiltInRisuSpec: true,
      selectedRisuRefs: [],
      postHistoryPrompt: '',
      customEndpointFormat: 'openai',
      customHeaders: {},
      customBodyJson: '',
      vertexProjectId: '',
      vertexLocation: 'us-central1',
      vertexAuthMode: 'service-account',
      vertexServiceAccount: null,
      cliPreset: 'agy',
      cliCommand: 'agy',
      cliArgs: '',
      cliMode: 'propose-only',
      cliTimeoutSec: 180,
      tokenizer: 'approx',
    };
  }
}

export function toPublicAiConfig(cfg: AiStoredConfig): AiPublicConfig {
  const hasApiKey = cfg.apiKey.trim().length > 0;
  const hasVertexServiceAccount = Boolean(cfg.vertexServiceAccount?.private_key);
  const hasCredentials =
    cfg.provider === 'local-cli'
      ? cfg.cliCommand.trim().length > 0
      : cfg.provider === 'vertex-ai'
        ? cfg.vertexAuthMode === 'service-account'
          ? hasVertexServiceAccount
          : hasApiKey
        : cfg.provider === 'custom-endpoint'
          ? cfg.baseUrl.trim().length > 0
          : hasApiKey;

  return {
    provider: cfg.provider,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    hasApiKey,
    apiKeyHint: maskKey(cfg.apiKey),
    hasCredentials,
    temperature: cfg.temperature,
    customSystemPrompt: cfg.customSystemPrompt,
    systemPromptMode: cfg.systemPromptMode,
    includeEditProtocol: cfg.includeEditProtocol,
    includeBuiltInRisuSpec: cfg.includeBuiltInRisuSpec,
    selectedRisuRefs: cfg.selectedRisuRefs,
    bundledRisuRefs: listBundledRisuReferences(),
    postHistoryPrompt: cfg.postHistoryPrompt,
    defaultFullSystemPromptTemplate: DEFAULT_FULL_SYSTEM_PROMPT_TEMPLATE,
    builtInRisuSpecText: TOME_BUILTIN_RISUAI_SPEC,
    builtInRisuSpecTokens: estimateApproxTokens(TOME_BUILTIN_RISUAI_SPEC),
    customEndpointFormat: cfg.customEndpointFormat,
    customHeaderKeys: Object.keys(cfg.customHeaders),
    customBodyJson: cfg.customBodyJson,
    vertexProjectId: cfg.vertexProjectId || cfg.vertexServiceAccount?.project_id || '',
    vertexLocation: cfg.vertexLocation || 'us-central1',
    vertexAuthMode: cfg.vertexAuthMode,
    hasVertexServiceAccount,
    vertexClientEmail: cfg.vertexServiceAccount?.client_email ?? '',
    cliPreset: cfg.cliPreset,
    cliCommand: cfg.cliCommand,
    cliArgs: cfg.cliArgs,
    cliMode: cfg.cliMode,
    cliTimeoutSec: cfg.cliTimeoutSec,
    tokenizer: cfg.tokenizer,
    configPath: getAiConfigFilePath(),
  };
}

export async function saveAiConfig(input: AiConfigUpdateInput): Promise<AiPublicConfig> {
  const existing = await loadAiStoredConfig();
  const provider = normalizeProvider(input.provider, existing.provider);

  const nextKey = input.clearApiKey
    ? ''
    : input.apiKey !== undefined && input.apiKey.trim().length > 0
      ? input.apiKey.trim()
      : existing.apiKey;

  let nextSa = existing.vertexServiceAccount;
  if (input.clearVertexServiceAccount) {
    nextSa = null;
  } else if (
    input.vertexServiceAccountJson !== undefined &&
    input.vertexServiceAccountJson.trim().length > 0
  ) {
    nextSa = parseVertexServiceAccountJson(input.vertexServiceAccountJson);
  }

  const nextHeaders = input.clearCustomHeaders
    ? {}
    : input.customHeaders !== undefined
      ? sanitizeHeaders(input.customHeaders)
      : existing.customHeaders;

  let nextCustomBodyJson = existing.customBodyJson;
  if (input.customBodyJson !== undefined) {
    const trimmed = input.customBodyJson.trim();
    if (trimmed) {
      // Validate valid JSON object before persisting
      parseCustomBodyJson(trimmed);
      nextCustomBodyJson = trimmed;
    } else {
      nextCustomBodyJson = '';
    }
  }

  const nextBaseUrl =
    input.baseUrl !== undefined
      ? input.baseUrl.trim() ||
        (provider === 'vertex-ai' || provider === 'local-cli' ? '' : DEFAULT_BASE_URLS[provider])
      : provider !== existing.provider
        ? DEFAULT_BASE_URLS[provider]
        : existing.baseUrl;

  const nextModel =
    input.model !== undefined
      ? input.model.trim() || (provider === 'local-cli' ? '' : DEFAULT_MODELS[provider])
      : provider !== existing.provider
        ? DEFAULT_MODELS[provider]
        : existing.model;

  const nextVertexProjectId =
    input.vertexProjectId !== undefined && input.vertexProjectId.trim()
      ? input.vertexProjectId.trim()
      : nextSa?.project_id || existing.vertexProjectId;

  const nextCliPreset = normalizeCliPreset(input.cliPreset, existing.cliPreset);
  const nextCliCommand =
    input.cliCommand !== undefined
      ? input.cliCommand.trim()
      : nextCliPreset !== existing.cliPreset && nextCliPreset !== 'custom'
        ? nextCliPreset
        : existing.cliCommand || (nextCliPreset === 'custom' ? '' : nextCliPreset);

  const next: AiStoredConfig = {
    provider,
    baseUrl: nextBaseUrl,
    model: nextModel,
    apiKey: nextKey,
    temperature:
      typeof input.temperature === 'number' &&
      Number.isFinite(input.temperature) &&
      input.temperature >= 0 &&
      input.temperature <= 2
        ? input.temperature
        : existing.temperature,
    customSystemPrompt:
      input.customSystemPrompt !== undefined
        ? input.customSystemPrompt
        : existing.customSystemPrompt,
    systemPromptMode: normalizePromptMode(input.systemPromptMode, existing.systemPromptMode),
    includeEditProtocol:
      typeof input.includeEditProtocol === 'boolean'
        ? input.includeEditProtocol
        : existing.includeEditProtocol,
    includeBuiltInRisuSpec:
      typeof input.includeBuiltInRisuSpec === 'boolean'
        ? input.includeBuiltInRisuSpec
        : existing.includeBuiltInRisuSpec,
    selectedRisuRefs:
      input.selectedRisuRefs !== undefined
        ? normalizeSelectedRisuRefs(input.selectedRisuRefs)
        : existing.selectedRisuRefs,
    postHistoryPrompt:
      input.postHistoryPrompt !== undefined
        ? input.postHistoryPrompt
        : existing.postHistoryPrompt,
    customEndpointFormat: normalizeEndpointFormat(
      input.customEndpointFormat,
      existing.customEndpointFormat,
    ),
    customHeaders: nextHeaders,
    customBodyJson: nextCustomBodyJson,
    vertexProjectId: nextVertexProjectId,
    vertexLocation:
      input.vertexLocation?.trim() || existing.vertexLocation || 'us-central1',
    vertexAuthMode: normalizeVertexAuthMode(input.vertexAuthMode, existing.vertexAuthMode),
    vertexServiceAccount: nextSa,
    cliPreset: nextCliPreset,
    cliCommand: nextCliCommand,
    cliArgs: input.cliArgs !== undefined ? input.cliArgs : existing.cliArgs,
    cliMode: normalizeCliMode(input.cliMode, existing.cliMode),
    cliTimeoutSec:
      typeof input.cliTimeoutSec === 'number' &&
      Number.isFinite(input.cliTimeoutSec) &&
      input.cliTimeoutSec >= 10 &&
      input.cliTimeoutSec <= 600
        ? Math.round(input.cliTimeoutSec)
        : existing.cliTimeoutSec,
    tokenizer:
      input.tokenizer !== undefined
        ? normalizeTokenizerKind(input.tokenizer)
        : existing.tokenizer,
  };

  const dir = getLocalTomeConfigDir();
  const filePath = getAiConfigFilePath();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(filePath, `${JSON.stringify(next, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(filePath, 0o600).catch(() => {});

  return toPublicAiConfig(next);
}
