import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type AiProviderKind = 'openai-compatible' | 'anthropic' | 'gemini';

export interface AiStoredConfig {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
}

export interface AiPublicConfig {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  temperature: number;
  configPath: string;
}

export interface AiConfigUpdateInput {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  /** Omit or pass empty string to keep existing stored key unless clearApiKey is true */
  apiKey?: string;
  clearApiKey?: boolean;
  temperature?: number;
}

export const DEFAULT_BASE_URLS: Record<AiProviderKind, string> = {
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

export const DEFAULT_MODELS: Record<AiProviderKind, string> = {
  'openai-compatible': 'gpt-4o',
  anthropic: 'claude-3-7-sonnet-latest',
  gemini: 'gemini-2.5-pro',
};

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
    const provider: AiProviderKind =
      parsed.provider === 'anthropic' ||
      parsed.provider === 'gemini' ||
      parsed.provider === 'openai-compatible'
        ? parsed.provider
        : 'openai-compatible';
    return {
      provider,
      baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
        ? parsed.baseUrl.trim()
        : DEFAULT_BASE_URLS[provider],
      model: typeof parsed.model === 'string' && parsed.model.trim()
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
    };
  } catch {
    return {
      provider: 'openai-compatible',
      baseUrl: DEFAULT_BASE_URLS['openai-compatible'],
      model: DEFAULT_MODELS['openai-compatible'],
      apiKey: process.env.OPENAI_API_KEY ?? '',
      temperature: 0.4,
    };
  }
}

export function toPublicAiConfig(cfg: AiStoredConfig): AiPublicConfig {
  return {
    provider: cfg.provider,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    hasApiKey: cfg.apiKey.trim().length > 0,
    apiKeyHint: maskKey(cfg.apiKey),
    temperature: cfg.temperature,
    configPath: getAiConfigFilePath(),
  };
}

export async function saveAiConfig(
  input: AiConfigUpdateInput,
): Promise<AiPublicConfig> {
  const existing = await loadAiStoredConfig();
  const provider: AiProviderKind =
    input.provider === 'anthropic' ||
    input.provider === 'gemini' ||
    input.provider === 'openai-compatible'
      ? input.provider
      : existing.provider;

  const nextKey = input.clearApiKey
    ? ''
    : input.apiKey !== undefined && input.apiKey.trim().length > 0
      ? input.apiKey.trim()
      : existing.apiKey;

  const next: AiStoredConfig = {
    provider,
    baseUrl: input.baseUrl?.trim() || DEFAULT_BASE_URLS[provider],
    model: input.model?.trim() || DEFAULT_MODELS[provider],
    apiKey: nextKey,
    temperature:
      typeof input.temperature === 'number' &&
      Number.isFinite(input.temperature) &&
      input.temperature >= 0 &&
      input.temperature <= 2
        ? input.temperature
        : existing.temperature,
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
