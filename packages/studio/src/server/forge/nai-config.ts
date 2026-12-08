import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type NaiModelVersion =
  | 'v5'
  | 'v5-medium'
  | 'v5-curated'
  | 'v4.5'
  | 'v4.5-curated'
  | 'v4'
  | 'v4-curated';

export type NaiSampler =
  | 'k_euler_ancestral'
  | 'k_euler'
  | 'k_dpmpp_2s_ancestral'
  | 'k_dpmpp_2m'
  | 'k_dpmpp_sde'
  | 'k_dpmpp_2m_sde'
  | 'ddim_v3';

export type NaiNoiseSchedule = 'karras' | 'exponential' | 'polyexponential' | 'native';
export type NaiQualityPreset = 'standard' | 'light' | 'none';
export type NaiUcPreset = 'heavy' | 'light' | 'humanFocus' | 'furryFocus' | 'none';

export interface NaiStoredConfig {
  naiToken: string;
  modelVersion: NaiModelVersion;
  sampler: NaiSampler;
  steps: number;
  scale: number;
  cfgRescale: number;
  noiseSchedule: NaiNoiseSchedule;
  qualityPreset: NaiQualityPreset;
  ucPreset: NaiUcPreset;
  varietyPlus: boolean;
  transparentBackground: boolean;
  width: number;
  height: number;
  updatedAt: string;
}

export interface NaiPublicConfig {
  hasToken: boolean;
  tokenPreview: string;
  tokenSource: 'config' | 'env' | 'none';
  configPath: string;
  modelVersion: NaiModelVersion;
  sampler: NaiSampler;
  steps: number;
  scale: number;
  cfgRescale: number;
  noiseSchedule: NaiNoiseSchedule;
  qualityPreset: NaiQualityPreset;
  ucPreset: NaiUcPreset;
  varietyPlus: boolean;
  transparentBackground: boolean;
  width: number;
  height: number;
  updatedAt: string;
}

export interface NaiConfigUpdateInput {
  naiToken?: string;
  clearToken?: boolean;
  modelVersion?: NaiModelVersion;
  sampler?: NaiSampler;
  steps?: number;
  scale?: number;
  cfgRescale?: number;
  noiseSchedule?: NaiNoiseSchedule;
  qualityPreset?: NaiQualityPreset;
  ucPreset?: NaiUcPreset;
  varietyPlus?: boolean;
  transparentBackground?: boolean;
  width?: number;
  height?: number;
}

const VALID_MODELS = new Set<NaiModelVersion>([
  'v5',
  'v5-medium',
  'v5-curated',
  'v4.5',
  'v4.5-curated',
  'v4',
  'v4-curated',
]);

const VALID_SAMPLERS = new Set<NaiSampler>([
  'k_euler_ancestral',
  'k_euler',
  'k_dpmpp_2s_ancestral',
  'k_dpmpp_2m',
  'k_dpmpp_sde',
  'k_dpmpp_2m_sde',
  'ddim_v3',
]);

const VALID_SCHEDULES = new Set<NaiNoiseSchedule>([
  'karras',
  'exponential',
  'polyexponential',
  'native',
]);

const VALID_QUALITY = new Set<NaiQualityPreset>(['standard', 'light', 'none']);
const VALID_UC = new Set<NaiUcPreset>(['heavy', 'light', 'humanFocus', 'furryFocus', 'none']);

export function getForgeConfigDir(): string {
  const override = process.env.TOME_CONFIG_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.tome');
}

export function getNaiConfigFilePath(): string {
  return path.join(getForgeConfigDir(), 'image-gen-config.json');
}

function maskToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Number(n.toFixed(2))));
}

function snap64(val: unknown, fallback: number): number {
  const n = clampInt(val, fallback, 64, 2048);
  return Math.max(64, Math.round(n / 64) * 64);
}

export function defaultNaiConfig(): NaiStoredConfig {
  return {
    naiToken: '',
    modelVersion: 'v4.5',
    sampler: 'k_euler_ancestral',
    steps: 28,
    scale: 5.5,
    cfgRescale: 0,
    noiseSchedule: 'karras',
    qualityPreset: 'standard',
    ucPreset: 'heavy',
    varietyPlus: false,
    transparentBackground: false,
    width: 832,
    height: 1216,
    updatedAt: '',
  };
}

export function normalizeNaiModelVersion(v: unknown, fallback: NaiModelVersion = 'v4.5'): NaiModelVersion {
  return typeof v === 'string' && VALID_MODELS.has(v as NaiModelVersion)
    ? (v as NaiModelVersion)
    : fallback;
}

export async function loadNaiStoredConfig(): Promise<NaiStoredConfig> {
  const defaults = defaultNaiConfig();
  try {
    const raw = await readFile(getNaiConfigFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<NaiStoredConfig>;
    return {
      naiToken: typeof parsed.naiToken === 'string' ? parsed.naiToken.trim() : '',
      modelVersion: normalizeNaiModelVersion(parsed.modelVersion, defaults.modelVersion),
      sampler:
        typeof parsed.sampler === 'string' && VALID_SAMPLERS.has(parsed.sampler as NaiSampler)
          ? (parsed.sampler as NaiSampler)
          : defaults.sampler,
      steps: clampInt(parsed.steps, defaults.steps, 1, 50),
      scale: clampFloat(parsed.scale, defaults.scale, 1, 12),
      cfgRescale: clampFloat(parsed.cfgRescale, defaults.cfgRescale, 0, 1),
      noiseSchedule:
        typeof parsed.noiseSchedule === 'string' &&
        VALID_SCHEDULES.has(parsed.noiseSchedule as NaiNoiseSchedule)
          ? (parsed.noiseSchedule as NaiNoiseSchedule)
          : defaults.noiseSchedule,
      qualityPreset:
        typeof parsed.qualityPreset === 'string' &&
        VALID_QUALITY.has(parsed.qualityPreset as NaiQualityPreset)
          ? (parsed.qualityPreset as NaiQualityPreset)
          : defaults.qualityPreset,
      ucPreset:
        typeof parsed.ucPreset === 'string' && VALID_UC.has(parsed.ucPreset as NaiUcPreset)
          ? (parsed.ucPreset as NaiUcPreset)
          : defaults.ucPreset,
      varietyPlus: Boolean(parsed.varietyPlus),
      transparentBackground: Boolean(parsed.transparentBackground),
      width: snap64(parsed.width, defaults.width),
      height: snap64(parsed.height, defaults.height),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return defaults;
  }
}

export function resolveEffectiveNaiToken(cfg: NaiStoredConfig): {
  token: string;
  source: 'config' | 'env' | 'none';
} {
  if (cfg.naiToken.trim()) {
    return { token: cfg.naiToken.trim(), source: 'config' };
  }
  const envTok = process.env.NAI_API_TOKEN?.trim() || process.env.NOVELAI_TOKEN?.trim() || '';
  if (envTok) {
    return { token: envTok, source: 'env' };
  }
  return { token: '', source: 'none' };
}

export function toPublicNaiConfig(cfg: NaiStoredConfig): NaiPublicConfig {
  const resolved = resolveEffectiveNaiToken(cfg);
  return {
    hasToken: resolved.token.length > 0,
    tokenPreview: maskToken(resolved.token),
    tokenSource: resolved.source,
    configPath: getNaiConfigFilePath(),
    modelVersion: cfg.modelVersion,
    sampler: cfg.sampler,
    steps: cfg.steps,
    scale: cfg.scale,
    cfgRescale: cfg.cfgRescale,
    noiseSchedule: cfg.noiseSchedule,
    qualityPreset: cfg.qualityPreset,
    ucPreset: cfg.ucPreset,
    varietyPlus: cfg.varietyPlus,
    transparentBackground: cfg.transparentBackground,
    width: cfg.width,
    height: cfg.height,
    updatedAt: cfg.updatedAt,
  };
}

export async function saveNaiConfig(input: NaiConfigUpdateInput): Promise<NaiPublicConfig> {
  const prev = await loadNaiStoredConfig();
  const next: NaiStoredConfig = {
    naiToken: input.clearToken
      ? ''
      : typeof input.naiToken === 'string' && input.naiToken.trim().length > 0
        ? input.naiToken.trim()
        : prev.naiToken,
    modelVersion: normalizeNaiModelVersion(input.modelVersion, prev.modelVersion),
    sampler:
      typeof input.sampler === 'string' && VALID_SAMPLERS.has(input.sampler)
        ? input.sampler
        : prev.sampler,
    steps: input.steps !== undefined ? clampInt(input.steps, prev.steps, 1, 50) : prev.steps,
    scale: input.scale !== undefined ? clampFloat(input.scale, prev.scale, 1, 12) : prev.scale,
    cfgRescale:
      input.cfgRescale !== undefined
        ? clampFloat(input.cfgRescale, prev.cfgRescale, 0, 1)
        : prev.cfgRescale,
    noiseSchedule:
      typeof input.noiseSchedule === 'string' && VALID_SCHEDULES.has(input.noiseSchedule)
        ? input.noiseSchedule
        : prev.noiseSchedule,
    qualityPreset:
      typeof input.qualityPreset === 'string' && VALID_QUALITY.has(input.qualityPreset)
        ? input.qualityPreset
        : prev.qualityPreset,
    ucPreset:
      typeof input.ucPreset === 'string' && VALID_UC.has(input.ucPreset)
        ? input.ucPreset
        : prev.ucPreset,
    varietyPlus:
      input.varietyPlus !== undefined ? Boolean(input.varietyPlus) : prev.varietyPlus,
    transparentBackground:
      input.transparentBackground !== undefined
        ? Boolean(input.transparentBackground)
        : prev.transparentBackground,
    width: input.width !== undefined ? snap64(input.width, prev.width) : prev.width,
    height: input.height !== undefined ? snap64(input.height, prev.height) : prev.height,
    updatedAt: new Date().toISOString(),
  };

  const dir = getForgeConfigDir();
  const filePath = getNaiConfigFilePath();
  await mkdir(dir, { recursive: true });
  await writeFile(filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  await chmod(filePath, 0o600).catch(() => {});
  return toPublicNaiConfig(next);
}
