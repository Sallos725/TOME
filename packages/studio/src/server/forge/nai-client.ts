/**
 * NovelAI Image Generation API client for TOME Asset Forge.
 *
 * Protocol metadata (V5 / V4.5 / V4 model IDs, quality tags, UC presets,
 * V5 Medium fixedSettings, and digit-edged weight group padding) is informed by
 * NovelAI official docs and MIT-licensed SDStudio (sunho / Dd154663).
 */
import { randomInt } from 'node:crypto';
import { readZipEntries } from '@tome/core';
import type {
  NaiModelVersion,
  NaiNoiseSchedule,
  NaiQualityPreset,
  NaiSampler,
  NaiUcPreset,
} from './nai-config.js';

export const NAI_IMAGE_ENDPOINT = 'https://image.novelai.net';

export interface NaiModelSpec {
  version: NaiModelVersion;
  label: string;
  generationModelId: string;
  inpaintModelId: string;
  isV5: boolean;
  paramsVersion: 3 | 4;
  supportedSamplers: readonly NaiSampler[];
  maxSteps: number;
  maxScale: number;
  supportsCfgRescale: boolean;
  supportsVarietyPlus: boolean;
  supportsTransparentBackground: boolean;
  supportsCharacterReference: boolean;
  forcedNoiseSchedule?: NaiNoiseSchedule;
  fixedSettings?: {
    steps: number;
    sampler: NaiSampler;
    ucPreset: 'heavy';
  };
}

const LEGACY_SAMPLERS: readonly NaiSampler[] = [
  'k_euler_ancestral',
  'k_euler',
  'k_dpmpp_2s_ancestral',
  'k_dpmpp_2m',
  'k_dpmpp_sde',
  'k_dpmpp_2m_sde',
  'ddim_v3',
];

const V5_SAMPLERS: readonly NaiSampler[] = [
  'k_euler_ancestral',
  'k_euler',
  'k_dpmpp_2s_ancestral',
  'k_dpmpp_2m_sde',
  'k_dpmpp_2m',
  'k_dpmpp_sde',
];

export const NAI_MODEL_SPECS: Readonly<Record<NaiModelVersion, NaiModelSpec>> = {
  v5: {
    version: 'v5',
    label: 'NAI Diffusion V5 Full',
    generationModelId: 'nai-diffusion-5-full',
    inpaintModelId: 'nai-diffusion-5-full-inpainting',
    isV5: true,
    paramsVersion: 4,
    supportedSamplers: V5_SAMPLERS,
    maxSteps: 50,
    maxScale: 10,
    supportsCfgRescale: true,
    supportsVarietyPlus: false,
    supportsTransparentBackground: true,
    supportsCharacterReference: true,
    forcedNoiseSchedule: 'karras',
  },
  'v5-medium': {
    version: 'v5-medium',
    label: 'NAI Diffusion V5 Full (Medium Effort)',
    generationModelId: 'nai-diffusion-5-full-medium',
    inpaintModelId: 'nai-diffusion-5-full-medium-inpainting',
    isV5: true,
    paramsVersion: 4,
    supportedSamplers: V5_SAMPLERS,
    maxSteps: 50,
    maxScale: 10,
    supportsCfgRescale: false,
    supportsVarietyPlus: false,
    supportsTransparentBackground: true,
    supportsCharacterReference: false,
    forcedNoiseSchedule: 'karras',
    fixedSettings: {
      steps: 14,
      sampler: 'k_euler_ancestral',
      ucPreset: 'heavy',
    },
  },
  'v5-curated': {
    version: 'v5-curated',
    label: 'NAI Diffusion V5 Curated',
    generationModelId: 'nai-diffusion-5-curated',
    inpaintModelId: 'nai-diffusion-4-5-curated-inpainting',
    isV5: true,
    paramsVersion: 4,
    supportedSamplers: V5_SAMPLERS,
    maxSteps: 50,
    maxScale: 10,
    supportsCfgRescale: true,
    supportsVarietyPlus: false,
    supportsTransparentBackground: true,
    supportsCharacterReference: true,
    forcedNoiseSchedule: 'karras',
  },
  'v4.5': {
    version: 'v4.5',
    label: 'NAI Diffusion V4.5 Full',
    generationModelId: 'nai-diffusion-4-5-full',
    inpaintModelId: 'nai-diffusion-4-5-full-inpainting',
    isV5: false,
    paramsVersion: 3,
    supportedSamplers: LEGACY_SAMPLERS,
    maxSteps: 50,
    maxScale: 12,
    supportsCfgRescale: true,
    supportsVarietyPlus: true,
    supportsTransparentBackground: false,
    supportsCharacterReference: true,
  },
  'v4.5-curated': {
    version: 'v4.5-curated',
    label: 'NAI Diffusion V4.5 Curated',
    generationModelId: 'nai-diffusion-4-5-curated',
    inpaintModelId: 'nai-diffusion-4-5-curated-inpainting',
    isV5: false,
    paramsVersion: 3,
    supportedSamplers: LEGACY_SAMPLERS,
    maxSteps: 50,
    maxScale: 12,
    supportsCfgRescale: true,
    supportsVarietyPlus: true,
    supportsTransparentBackground: false,
    supportsCharacterReference: true,
  },
  v4: {
    version: 'v4',
    label: 'NAI Diffusion V4 Full',
    generationModelId: 'nai-diffusion-4-full',
    inpaintModelId: 'nai-diffusion-4-full-inpainting',
    isV5: false,
    paramsVersion: 3,
    supportedSamplers: LEGACY_SAMPLERS,
    maxSteps: 50,
    maxScale: 12,
    supportsCfgRescale: true,
    supportsVarietyPlus: true,
    supportsTransparentBackground: false,
    supportsCharacterReference: false,
  },
  'v4-curated': {
    version: 'v4-curated',
    label: 'NAI Diffusion V4 Curated',
    generationModelId: 'nai-diffusion-4-curated-preview',
    inpaintModelId: 'nai-diffusion-4-curated-inpainting',
    isV5: false,
    paramsVersion: 3,
    supportedSamplers: LEGACY_SAMPLERS,
    maxSteps: 50,
    maxScale: 12,
    supportsCfgRescale: true,
    supportsVarietyPlus: true,
    supportsTransparentBackground: false,
    supportsCharacterReference: false,
  },
};

const QUALITY_TAGS_BY_MODEL: Record<NaiModelVersion, string> = {
  v5: 'very aesthetic, masterpiece, no text',
  'v5-medium': 'very aesthetic, masterpiece, no text',
  'v5-curated': 'very aesthetic, masterpiece, no text',
  'v4.5': 'very aesthetic, masterpiece, no text',
  'v4.5-curated': 'location, masterpiece, no text, -0.8::feet::, rating:general',
  v4: 'no text, best quality, very aesthetic, absurdres',
  'v4-curated': 'rating:general, amazing quality, very aesthetic, absurdres',
};

const V5_QUALITY_PRESETS: Record<NaiQualityPreset, string> = {
  standard: 'very aesthetic, masterpiece, no text',
  light: 'very aesthetic, amazing quality, no text',
  none: '',
};

const V45_FULL_HEAVY =
  'nsfw, lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page';

const V5_HEAVY =
  'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page';

const V5_FURRY =
  '{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic';

const V5_UC_TABLE: Partial<Record<NaiUcPreset, string>> = {
  heavy: V5_HEAVY,
  light:
    'lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::',
  humanFocus: `${V5_HEAVY}, @_@, mismatched pupils, glowing eyes, bad anatomy`,
  furryFocus: V5_FURRY,
};

const UC_PRESETS_BY_MODEL: Record<NaiModelVersion, Partial<Record<NaiUcPreset, string>>> = {
  v5: V5_UC_TABLE,
  'v5-medium': V5_UC_TABLE,
  'v5-curated': V5_UC_TABLE,
  'v4.5': {
    heavy: V45_FULL_HEAVY,
    light:
      'nsfw, lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page',
    humanFocus: `${V45_FULL_HEAVY}, @_@, mismatched pupils, glowing eyes, bad anatomy`,
    furryFocus: `nsfw, ${V5_FURRY}`,
  },
  'v4.5-curated': {
    heavy:
      'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page',
    light:
      'blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page',
    humanFocus:
      'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, negative space, blank page',
  },
  v4: {
    heavy:
      'nsfw, blurry, lowres, error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, multiple views, logo, too many watermarks, white blank page, blank page',
    light:
      'nsfw, blurry, lowres, error, worst quality, bad quality, jpeg artifacts, very displeasing, white blank page, blank page',
  },
  'v4-curated': {
    heavy:
      'blurry, lowres, error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, logo, dated, signature, multiple views, gigantic breasts, white blank page, blank page',
    light:
      'blurry, lowres, error, worst quality, bad quality, jpeg artifacts, very displeasing, logo, dated, signature',
  },
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Resolves the NovelAI image endpoint.
 * For automated testing only, TOME_NAI_API_BASE may override the endpoint ONLY
 * when pointing to a loopback address (preventing accidental token exfiltration).
 */
export function resolveNaiImageEndpoint(envOverride = process.env.TOME_NAI_API_BASE): string {
  const raw = envOverride?.trim();
  if (!raw) return NAI_IMAGE_ENDPOINT;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return NAI_IMAGE_ENDPOINT;
    const host = url.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(host) && !/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
      return NAI_IMAGE_ENDPOINT;
    }
    return `${url.protocol}//${url.host}`;
  } catch {
    return NAI_IMAGE_ENDPOINT;
  }
}

/**
 * Avoids NovelAI's parser bug where a tag starting/ending with a digit directly
 * touches `::` inside a numeric weight group (e.g. `1.5::1girl::` -> `1.5:: 1girl ::`).
 */
export function padDigitEdgedWeightGroups(text: string): string {
  return text.replace(
    /(-?\d+(?:\.\d+)?::)([^:]+?)(::)/g,
    (_m, open: string, inner: string, close: string) => {
      const lead = /^\d/.test(inner) ? ` ${inner}` : inner;
      const padded = /\d$/.test(lead) ? `${lead} ` : lead;
      return `${open}${padded}${close}`;
    },
  );
}

/**
 * Expands both `@ChunkName` and SDStudio `<LibraryName.pieceName>` snippets safely
 * (max depth 5 to prevent cycles) and collapses stray empty commas when a piece is blank.
 */
export function expandPromptChunks(
  prompt: string,
  chunks: Array<{ name: string; content: string }>,
): string {
  if (!prompt || chunks.length === 0) return prompt;
  const map = new Map<string, string>();
  for (const c of chunks) {
    const k = c.name.trim();
    if (k) map.set(k, c.content);
  }
  if (map.size === 0) return prompt;

  let current = prompt;
  for (let depth = 0; depth < 5; depth++) {
    let replaced = false;
    // SDStudio `<Library.piece>` syntax (supports spaces & Korean)
    current = current.replace(/<([^<>]+)>/g, (match, rawKey: string) => {
      const val = map.get(rawKey.trim());
      if (val === undefined) return match;
      replaced = true;
      return val;
    });
    // TOME / NAI `@ChunkName` syntax
    current = current.replace(/@([A-Za-z0-9_.\-\uAC00-\uD7A3]+)/g, (match, name: string) => {
      const val = map.get(name);
      if (val === undefined) return match;
      replaced = true;
      return val;
    });
    if (!replaced) break;
  }

  // Tidy up stray commas introduced by blank chunks (e.g. "<lib.eyes>, looking at viewer")
  return current
    .replace(/^\s*(?:,\s*)+/, '')
    .replace(/,\s*(?:,\s*)+/g, ', ')
    .replace(/(?:,\s*)+\s*$/, '')
    .trim();
}

export function mergeNaiQualityTags(
  prompt: string,
  version: NaiModelVersion,
  preset: NaiQualityPreset,
  transparentBackground = false,
): string {
  let out = prompt.trim();
  const spec = NAI_MODEL_SPECS[version];
  if (transparentBackground && spec.supportsTransparentBackground) {
    out = out ? `transparent background, ${out}` : 'transparent background';
  }
  if (preset === 'none') return out;
  const suffix = spec.isV5 ? V5_QUALITY_PRESETS[preset] : QUALITY_TAGS_BY_MODEL[version];
  if (!suffix) return out;
  return out ? `${out}, ${suffix}` : suffix;
}

export function mergeNaiUcPreset(
  uc: string,
  version: NaiModelVersion,
  preset: NaiUcPreset,
): string {
  const trimmed = uc.trim();
  if (preset === 'none') return trimmed;
  const prefix = UC_PRESETS_BY_MODEL[version]?.[preset] ?? '';
  if (!prefix) return trimmed;
  return trimmed ? `${prefix}, ${trimmed}` : prefix;
}

function qualityHintId(preset: NaiQualityPreset): number {
  return preset === 'standard' ? 1 : preset === 'light' ? 3 : 0;
}

function ucHintId(preset: NaiUcPreset): number {
  const map: Record<NaiUcPreset, number> = {
    none: 0,
    heavy: 2,
    light: 3,
    humanFocus: 4,
    furryFocus: 5,
  };
  return map[preset];
}

function ucApiIndex(preset: NaiUcPreset): number {
  const map: Record<NaiUcPreset, number> = {
    heavy: 0,
    light: 1,
    furryFocus: 2,
    humanFocus: 3,
    none: 4,
  };
  return map[preset];
}

export interface NaiCharacterPromptInput {
  prompt: string;
  uc?: string;
  center?: { x: number; y: number };
}

export interface NaiGenerateInput {
  prompt: string;
  negativePrompt?: string;
  modelVersion: NaiModelVersion;
  width: number;
  height: number;
  steps: number;
  scale: number;
  sampler: NaiSampler;
  noiseSchedule?: NaiNoiseSchedule;
  cfgRescale?: number;
  qualityPreset?: NaiQualityPreset;
  ucPreset?: NaiUcPreset;
  varietyPlus?: boolean;
  transparentBackground?: boolean;
  seed?: number;
  useCoords?: boolean;
  characterPrompts?: NaiCharacterPromptInput[];
  /** Reserved for Phase 2 (img2img / inpainting) */
  action?: 'generate' | 'img2img' | 'infill';
  imageBase64?: string;
  maskBase64?: string;
  strength?: number;
  noise?: number;
}

export interface NaiBuiltPayload {
  modelId: string;
  seed: number;
  finalPrompt: string;
  finalUc: string;
  body: Record<string, unknown>;
}

export function buildNaiGeneratePayload(input: NaiGenerateInput): NaiBuiltPayload {
  const spec = NAI_MODEL_SPECS[input.modelVersion];
  const action = input.action ?? 'generate';
  const modelId = action === 'infill' ? spec.inpaintModelId : spec.generationModelId;

  const fixed = spec.fixedSettings;
  const sampler: NaiSampler = fixed
    ? fixed.sampler
    : spec.supportedSamplers.includes(input.sampler)
      ? input.sampler
      : 'k_euler_ancestral';

  const steps = fixed ? fixed.steps : Math.max(1, Math.min(spec.maxSteps, Math.round(input.steps)));
  const scale = Math.max(1, Math.min(spec.maxScale, input.scale));
  const qualityPreset: NaiQualityPreset = input.qualityPreset ?? 'standard';
  const ucPreset: NaiUcPreset = fixed ? fixed.ucPreset : (input.ucPreset ?? 'heavy');
  const transparentBg = Boolean(
    spec.supportsTransparentBackground && input.transparentBackground,
  );

  const finalPrompt = padDigitEdgedWeightGroups(
    mergeNaiQualityTags(input.prompt, input.modelVersion, qualityPreset, transparentBg),
  );
  const finalUc = fixed
    ? mergeNaiUcPreset('', input.modelVersion, fixed.ucPreset)
    : padDigitEdgedWeightGroups(
        mergeNaiUcPreset(input.negativePrompt ?? '', input.modelVersion, ucPreset),
      );

  const seed =
    typeof input.seed === 'number' && Number.isInteger(input.seed) && input.seed > 0
      ? input.seed
      : randomInt(1, 0xffffffff);

  const charEntries = (input.characterPrompts ?? [])
    .map((c) => ({
      prompt: padDigitEdgedWeightGroups(c.prompt.trim()),
      uc: fixed ? '' : padDigitEdgedWeightGroups((c.uc ?? '').trim()),
      center: c.center ?? { x: 0.5, y: 0.5 },
    }))
    .filter((c) => c.prompt.length > 0);

  const v4Prompt = {
    caption: {
      base_caption: finalPrompt,
      char_captions: charEntries.map((c) => ({
        char_caption: c.prompt,
        centers: [c.center],
      })),
    },
    use_coords: Boolean(input.useCoords),
    use_order: true,
  };

  const v4NegativePrompt: Record<string, unknown> = {
    caption: {
      base_caption: finalUc,
      char_captions: charEntries.map((c) => ({
        char_caption: c.uc,
        centers: [c.center],
      })),
    },
  };

  const parameters: Record<string, unknown> = spec.isV5
    ? {
        params_version: spec.paramsVersion,
        width: input.width,
        height: input.height,
        noise_schedule: spec.forcedNoiseSchedule ?? 'karras',
        scale,
        sampler,
        steps,
        noise: input.noise ?? 0,
        seed,
        n_samples: 1,
        negative_prompt: finalUc,
        strength: input.strength ?? 0.7,
        characterPrompts: charEntries,
        use_coords: Boolean(input.useCoords),
        skip_cfg_above_sigma: null,
        prefer_brownian: sampler === 'k_euler_ancestral',
        deliberate_euler_ancestral_bug: false,
        tag_hint_qt: qualityHintId(qualityPreset),
        tag_hint_uc_preset: ucHintId(ucPreset),
        tag_hint_transparent_background: transparentBg,
        v4_prompt: v4Prompt,
        v4_negative_prompt: v4NegativePrompt,
      }
    : {
        params_version: 3,
        width: input.width,
        height: input.height,
        noise_schedule: input.noiseSchedule ?? 'karras',
        controlnet_strength: 1,
        dynamic_thresholding: false,
        scale,
        sampler,
        steps,
        noise: input.noise ?? 0,
        seed,
        n_samples: 1,
        ucPreset: ucApiIndex(ucPreset),
        negative_prompt: finalUc,
        strength: input.strength ?? 0.7,
        qualityToggle: qualityPreset !== 'none',
        characterPrompts: charEntries,
        use_coords: Boolean(input.useCoords),
        legacy: false,
        legacy_v3_extend: false,
        prefer_brownian: true,
        autoSmea: false,
        legacy_uc: false,
        cfg_rescale: input.cfgRescale ?? 0,
        skip_cfg_above_sigma: null,
        v4_prompt: v4Prompt,
        v4_negative_prompt: { ...v4NegativePrompt, legacy_uc: false },
      };

  if (spec.isV5 && spec.supportsCfgRescale) {
    parameters.cfg_rescale = input.cfgRescale ?? 0;
  }

  if (sampler === 'k_euler_ancestral') {
    parameters.deliberate_euler_ancestral_bug = false;
  }

  if (!spec.isV5 && spec.supportsVarietyPlus && input.varietyPlus) {
    const sigmaCoef =
      input.modelVersion === 'v4.5' || input.modelVersion === 'v4.5-curated' ? 58 : 19;
    const pixelRatio = (input.width * input.height) / (832 * 1216);
    parameters.skip_cfg_above_sigma = sigmaCoef * Math.sqrt(pixelRatio);
  }

  if (input.imageBase64) {
    parameters.image = input.imageBase64;
  }
  if (input.maskBase64) {
    parameters.mask = input.maskBase64;
  }
  if (action === 'infill') {
    parameters.add_original_image = true;
    parameters.img2img = {
      strength: input.strength ?? 0.7,
      begin_from_sigma: null,
      noise: 0,
      extra_noise_seed: seed,
      color_correct: true,
    };
  } else if (action === 'img2img') {
    parameters.img2img = {
      strength: input.strength ?? 0.65,
      begin_from_sigma: null,
      noise: input.noise ?? 0,
      extra_noise_seed: seed,
      color_correct: true,
    };
  }

  const body: Record<string, unknown> = {
    input: finalPrompt,
    model: modelId,
    action,
    parameters,
  };
  if (spec.isV5) {
    body.use_new_shared_trial = true;
  }

  return { modelId, seed, finalPrompt, finalUc, body };
}

export interface NaiGenerateResult {
  bytes: Uint8Array;
  seed: number;
  modelId: string;
  finalPrompt: string;
  finalUc: string;
}

export async function generateNaiImage(
  token: string,
  input: NaiGenerateInput,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<NaiGenerateResult> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('NovelAI API token is not configured');
  }

  const built = buildNaiGeneratePayload(input);
  const baseUrl = resolveNaiImageEndpoint();
  const timeoutMs = options?.timeoutMs ?? 120_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const resp = await fetch(`${baseUrl}/ai/generate-image`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/x-zip-compressed, application/zip, application/octet-stream',
      },
      body: JSON.stringify(built.body),
      signal: controller.signal,
    });

    if (!resp.ok) {
      let detail = '';
      try {
        const txt = await resp.text();
        try {
          const parsed = JSON.parse(txt) as { message?: string };
          detail = parsed.message || txt;
        } catch {
          detail = txt;
        }
      } catch {
        // ignore body read error
      }
      throw new Error(`NovelAI HTTP ${resp.status}${detail ? `: ${detail.slice(0, 240)}` : ''}`);
    }

    const buf = new Uint8Array(await resp.arrayBuffer());
    const entries = readZipEntries(buf);
    const first = Array.from(entries.values()).find((e) => e.data.byteLength > 0);
    if (!first) {
      throw new Error('NovelAI returned an empty ZIP archive');
    }

    return {
      bytes: first.data,
      seed: built.seed,
      modelId: built.modelId,
      finalPrompt: built.finalPrompt,
      finalUc: built.finalUc,
    };
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export interface NaiAccountStatus {
  ok: boolean;
  anlas: number;
  fixedAnlas: number;
  purchasedAnlas: number;
  subscriptionTier: number;
  opusActive: boolean;
  opusUsagePercent: number | null;
  error?: string;
}

export async function fetchNaiAccountStatus(token: string): Promise<NaiAccountStatus> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return {
      ok: false,
      anlas: 0,
      fixedAnlas: 0,
      purchasedAnlas: 0,
      subscriptionTier: 0,
      opusActive: false,
      opusUsagePercent: null,
      error: 'NovelAI token is not configured',
    };
  }

  const baseUrl = resolveNaiImageEndpoint();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const resp = await fetch(`${baseUrl}/user/data`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return {
        ok: false,
        anlas: 0,
        fixedAnlas: 0,
        purchasedAnlas: 0,
        subscriptionTier: 0,
        opusActive: false,
        opusUsagePercent: null,
        error: `NovelAI HTTP ${resp.status}${txt ? `: ${txt.slice(0, 180)}` : ''}`,
      };
    }
    const data = (await resp.json()) as {
      subscription?: {
        active?: boolean;
        tier?: number;
        trainingStepsLeft?: {
          fixedTrainingStepsLeft?: number;
          purchasedTrainingSteps?: number;
        };
        usage?: {
          percent?: number;
        };
      };
    };
    const sub = data.subscription ?? {};
    const fixedAnlas = Number(sub.trainingStepsLeft?.fixedTrainingStepsLeft ?? 0) || 0;
    const purchasedAnlas = Number(sub.trainingStepsLeft?.purchasedTrainingSteps ?? 0) || 0;
    const tier = Number(sub.tier ?? 0) || 0;
    const opusActive = Boolean(sub.active && tier === 3);
    const opusUsagePercent =
      opusActive && typeof sub.usage?.percent === 'number' && Number.isFinite(sub.usage.percent)
        ? Math.max(0, Math.round(sub.usage.percent))
        : null;

    return {
      ok: true,
      anlas: fixedAnlas + purchasedAnlas,
      fixedAnlas,
      purchasedAnlas,
      subscriptionTier: tier,
      opusActive,
      opusUsagePercent,
    };
  } catch (err) {
    return {
      ok: false,
      anlas: 0,
      fixedAnlas: 0,
      purchasedAnlas: 0,
      subscriptionTier: 0,
      opusActive: false,
      opusUsagePercent: null,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
