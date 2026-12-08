import { randomBytes } from 'node:crypto';
import type {
  ForgeCharacterPreset,
  ForgeProject,
  ForgePromptChunk,
  ForgeScene,
} from './forge-store.js';

export interface SdStudioImportOptions {
  mode?: 'replace' | 'merge';
  importGlobalPrompts?: boolean;
  subdir?: string;
}

export interface SdStudioImportSummary {
  presetName: string;
  importedScenes: number;
  importedChunks: number;
  importedCharacters: number;
  importedGlobalPrompts: boolean;
}

interface RawSdPreset {
  type?: string;
  name?: string;
  frontPrompt?: string;
  backPrompt?: string;
  uc?: string;
}

interface RawSdSlotItem {
  prompt?: string;
  enabled?: boolean;
}

interface RawSdScene {
  name?: string;
  resolution?: string | { width?: number; height?: number };
  slots?: RawSdSlotItem[][];
  sceneCharacterUC?: string;
}

interface RawSdLibrary {
  name?: string;
  pieces?: Array<{ name?: string; prompt?: string }>;
}

interface RawSdJson {
  name?: string;
  selectedWorkflow?: { workflowType?: string; presetName?: string };
  presets?: Record<string, RawSdPreset[]>;
  scenes?: Record<string, RawSdScene> | RawSdScene[];
  library?: Record<string, RawSdLibrary>;
  characterPresets?: Record<string, { name?: string; prompt?: string; uc?: string }>;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

function slugifyAssetName(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\uAC00-\uD7A3_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'scene'
  );
}

export function resolveSdStudioResolution(
  raw: RawSdScene['resolution'],
): { width: number; height: number } {
  if (raw && typeof raw === 'object') {
    const w = Number(raw.width);
    const h = Number(raw.height);
    if (Number.isFinite(w) && Number.isFinite(h) && w >= 64 && h >= 64) {
      return { width: Math.round(w / 64) * 64, height: Math.round(h / 64) * 64 };
    }
  }
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : 'portrait';
  switch (key) {
    case 'landscape':
      return { width: 1216, height: 832 };
    case 'square':
      return { width: 1024, height: 1024 };
    case 'large_portrait':
      return { width: 1024, height: 1536 };
    case 'large_landscape':
      return { width: 1536, height: 1024 };
    case 'large_square':
      return { width: 1472, height: 1472 };
    case 'wallpaper_portrait':
      return { width: 1088, height: 1920 };
    case 'wallpaper_landscape':
      return { width: 1920, height: 1088 };
    case 'small_portrait':
      return { width: 512, height: 768 };
    case 'small_landscape':
      return { width: 768, height: 512 };
    case 'small_square':
      return { width: 640, height: 640 };
    case 'portrait':
    default:
      return { width: 832, height: 1216 };
  }
}

function pickBestPreset(data: RawSdJson): RawSdPreset | null {
  const presetsObj = data.presets ?? {};
  const candidates: RawSdPreset[] = [];

  const selType = data.selectedWorkflow?.workflowType;
  const selName = data.selectedWorkflow?.presetName;
  if (selType && Array.isArray(presetsObj[selType])) {
    const exact = presetsObj[selType]!.find((p) => p.name === selName);
    if (exact) candidates.push(exact);
    candidates.push(...presetsObj[selType]!);
  }
  for (const key of ['SDImageGen', 'SDImageGenEasy']) {
    if (Array.isArray(presetsObj[key])) {
      candidates.push(...presetsObj[key]!);
    }
  }
  for (const list of Object.values(presetsObj)) {
    if (Array.isArray(list)) candidates.push(...list);
  }

  // Prefer the first preset that actually carries non-empty front/back/uc prompts
  const rich = candidates.find(
    (p) =>
      (p.frontPrompt ?? '').trim().length > 0 ||
      (p.backPrompt ?? '').trim().length > 0 ||
      (p.uc ?? '').trim().length > 0,
  );
  return rich ?? candidates[0] ?? null;
}

function extractSlotVariants(slots: RawSdScene['slots']): string[] {
  if (!Array.isArray(slots) || slots.length === 0) return [];
  const rowLists: string[][] = [];
  for (const row of slots) {
    if (!Array.isArray(row)) continue;
    const enabledPrompts = row
      .filter((item) => item && item.enabled !== false && typeof item.prompt === 'string')
      .map((item) => item.prompt!.trim())
      .filter(Boolean);
    if (enabledPrompts.length > 0) {
      rowLists.push(enabledPrompts);
    }
  }
  if (rowLists.length === 0) return [];
  if (rowLists.length === 1) return rowLists[0]!;

  // Combine multi-row slots cleanly (cap combinations at 24)
  let combos = [...rowLists[0]!];
  for (let r = 1; r < rowLists.length; r++) {
    const next: string[] = [];
    for (const a of combos) {
      for (const b of rowLists[r]!) {
        next.push(`${a}, ${b}`);
        if (next.length >= 24) break;
      }
      if (next.length >= 24) break;
    }
    combos = next;
  }
  return combos;
}

export function importSdStudioPresetIntoProject(
  current: ForgeProject,
  rawJsonText: string,
  options: SdStudioImportOptions = {},
): { project: ForgeProject; summary: SdStudioImportSummary } {
  let parsed: RawSdJson;
  try {
    parsed = JSON.parse(rawJsonText) as RawSdJson;
  } catch (err) {
    throw new Error(
      `Invalid SDStudio JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('SDStudio preset JSON must be a JSON object');
  }

  const mode = options.mode ?? 'replace';
  const subdir = options.subdir?.trim() || 'portraits';
  const importGlobal = options.importGlobalPrompts !== false;
  const presetName = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'SDStudio Preset';

  // 1. Extract library pieces (<LibraryName.pieceName>)
  const importedChunks: ForgePromptChunk[] = [];
  if (parsed.library && typeof parsed.library === 'object') {
    for (const [libKey, lib] of Object.entries(parsed.library)) {
      const libName = (lib?.name ?? libKey).trim();
      if (!Array.isArray(lib?.pieces)) continue;
      for (const piece of lib.pieces) {
        const pieceName = (piece?.name ?? '').trim();
        if (!pieceName) continue;
        importedChunks.push({
          id: makeId('chunk'),
          name: `${libName}.${pieceName}`,
          content: typeof piece.prompt === 'string' ? piece.prompt.trim() : '',
        });
      }
    }
  }

  // 2. Extract global front/back/UC prompts
  const bestPreset = pickBestPreset(parsed);
  let globalPositive = current.globalPositive;
  let globalSuffix = current.globalSuffix ?? '';
  let globalNegative = current.globalNegative;
  let importedGlobalPrompts = false;

  if (importGlobal && bestPreset) {
    if (bestPreset.frontPrompt?.trim()) {
      globalPositive = bestPreset.frontPrompt.trim();
      importedGlobalPrompts = true;
    }
    if (bestPreset.backPrompt?.trim()) {
      globalSuffix = bestPreset.backPrompt.trim();
      importedGlobalPrompts = true;
    }
    if (bestPreset.uc?.trim()) {
      globalNegative = bestPreset.uc.trim();
      importedGlobalPrompts = true;
    }
  }

  // 3. Extract characterPresets if present
  const importedCharacters: ForgeCharacterPreset[] = [];
  if (parsed.characterPresets && typeof parsed.characterPresets === 'object') {
    for (const [key, ch] of Object.entries(parsed.characterPresets)) {
      if (!ch || typeof ch !== 'object') continue;
      importedCharacters.push({
        id: makeId('char'),
        name: (ch.name ?? key).trim() || key,
        prompt: typeof ch.prompt === 'string' ? ch.prompt.trim() : '',
        negative: typeof ch.uc === 'string' ? ch.uc.trim() : '',
        defaultSubdir: subdir,
      });
    }
  }

  const nextCharacters =
    mode === 'replace' && importedCharacters.length > 0
      ? importedCharacters
      : [...current.characters, ...importedCharacters];
  const defaultCharId = nextCharacters[0]?.id;

  // 4. Extract scenes & multi-slot variations
  const rawSceneList: RawSdScene[] = Array.isArray(parsed.scenes)
    ? parsed.scenes
    : parsed.scenes && typeof parsed.scenes === 'object'
      ? Object.values(parsed.scenes)
      : [];

  if (rawSceneList.length === 0 && importedChunks.length === 0 && !importedGlobalPrompts) {
    throw new Error('No SDStudio scenes, library pieces, or presets found in this JSON file');
  }

  const usedAssetNames = new Set<string>(
    mode === 'merge' ? current.scenes.map((s) => s.assetName) : [],
  );

  const importedScenes: ForgeScene[] = [];
  for (let i = 0; i < rawSceneList.length; i++) {
    const sc = rawSceneList[i];
    if (!sc || typeof sc !== 'object') continue;
    const name = (sc.name ?? `scene_${i + 1}`).trim() || `scene_${i + 1}`;
    const res = resolveSdStudioResolution(sc.resolution);
    const variants = extractSlotVariants(sc.slots);
    const primaryPrompt = variants[0] ?? '';

    const baseAsset = slugifyAssetName(name);
    let assetName = baseAsset;
    let suffix = 2;
    while (usedAssetNames.has(assetName)) {
      assetName = `${baseAsset}_${suffix++}`;
    }
    usedAssetNames.add(assetName);

    importedScenes.push({
      id: makeId('scene'),
      name,
      characterId: defaultCharId,
      prompt: primaryPrompt,
      slotVariants: variants.length > 1 ? variants : undefined,
      negative: typeof sc.sceneCharacterUC === 'string' ? sc.sceneCharacterUC.trim() : '',
      assetName,
      subdir,
      width: res.width,
      height: res.height,
      drafts: [],
    });
  }

  // Merge chunks by name (incoming overrides same-named chunk)
  const chunkMap = new Map<string, ForgePromptChunk>();
  for (const c of current.chunks) chunkMap.set(c.name, c);
  for (const c of importedChunks) chunkMap.set(c.name, c);

  const nextProject: ForgeProject = {
    version: 1,
    globalPositive,
    globalSuffix,
    globalNegative,
    chunks: Array.from(chunkMap.values()),
    characters: nextCharacters,
    scenes: mode === 'replace' && importedScenes.length > 0 ? importedScenes : [...current.scenes, ...importedScenes],
    updatedAt: new Date().toISOString(),
  };

  return {
    project: nextProject,
    summary: {
      presetName,
      importedScenes: importedScenes.length,
      importedChunks: importedChunks.length,
      importedCharacters: importedCharacters.length,
      importedGlobalPrompts,
    },
  };
}
