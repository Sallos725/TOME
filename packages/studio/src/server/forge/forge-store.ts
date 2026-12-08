import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BotIR } from '@tome/core';
import { uploadWorkspaceAsset } from '../assets.js';
import { assertInsideWorkspace } from '../writeback.js';

export interface ForgePromptChunk {
  id: string;
  name: string;
  content: string;
}

export interface ForgeCharacterPreset {
  id: string;
  name: string;
  loreUid?: string;
  prompt: string;
  negative: string;
  defaultSubdir: string;
}

export interface ForgeDraftItem {
  id: string;
  sceneId: string;
  filename: string;
  seed: number;
  modelId: string;
  width: number;
  height: number;
  finalPrompt: string;
  createdAt: string;
  promotedTo?: string;
}

export interface ForgeScene {
  id: string;
  name: string;
  characterId?: string;
  prompt: string;
  /** Optional SDStudio multi-slot variation prompts */
  slotVariants?: string[];
  negative: string;
  assetName: string;
  subdir: string;
  width: number;
  height: number;
  drafts: ForgeDraftItem[];
}

export interface ForgeProject {
  version: 1;
  globalPositive: string;
  /** Optional suffix prompt appended after scene prompt (SDStudio backPrompt) */
  globalSuffix?: string;
  globalNegative: string;
  chunks: ForgePromptChunk[];
  characters: ForgeCharacterPreset[];
  scenes: ForgeScene[];
  updatedAt: string;
}

const FORGE_DIR_NAME = '.tome-forge';
const FORGE_PROJECT_FILE = `${FORGE_DIR_NAME}/forge.json`;
const FORGE_DRAFTS_REL = `${FORGE_DIR_NAME}/drafts`;

function sanitizeId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_\-]/g, '_');
  if (!cleaned) throw new Error('Invalid Forge identifier');
  return cleaned;
}

function sanitizeDraftFilename(raw: string): string {
  const base = path.basename(raw.trim()).replace(/[^a-zA-Z0-9._\-]/g, '_');
  if (!base || base === '.' || base === '..') {
    throw new Error('Invalid draft filename');
  }
  return base;
}

export function defaultForgeProject(ir: BotIR | null): ForgeProject {
  const charName = ir?.card.name?.trim() || 'Character';
  const charSlug =
    charName
      .toLowerCase()
      .replace(/[^a-z0-9\uAC00-\uD7A3]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'main';
  return {
    version: 1,
    globalPositive: '1girl, solo, upper body, looking at viewer, soft lighting, detailed eyes',
    globalSuffix: '',
    globalNegative: '',
    chunks: [
      { id: 'chunk-style', name: 'Style', content: 'anime coloring, painterly shading, cinematic lighting' },
      { id: 'chunk-portrait', name: 'Portrait', content: 'portrait, upper body, simple background' },
    ],
    characters: [
      {
        id: 'char-main',
        name: charName,
        prompt: '',
        negative: '',
        defaultSubdir: 'portraits',
      },
    ],
    scenes: [
      {
        id: 'scene-default',
        name: `${charName} — 기본`,
        characterId: 'char-main',
        prompt: '@Style, @Portrait, neutral expression, gentle smile',
        negative: '',
        assetName: `${charSlug}_default`,
        subdir: 'portraits',
        width: 832,
        height: 1216,
        drafts: [],
      },
    ],
    updatedAt: '',
  };
}

/**
 * Ensures `.tome-forge/drafts/` is ignored by Git so hundreds of discarded PNG
 * drafts never pollute the bot repository's Git history.
 */
async function ensureForgeDraftsGitignored(targetDir: string): Promise<void> {
  if (!existsSync(path.join(targetDir, '.git'))) return;
  const gitignorePath = path.join(targetDir, '.gitignore');
  const rule = '.tome-forge/drafts/';
  let content = '';
  if (existsSync(gitignorePath)) {
    content = await readFile(gitignorePath, 'utf8');
    if (content.split(/\r?\n/).some((line) => line.trim() === rule || line.trim() === '.tome-forge/')) {
      return;
    }
  }
  const suffix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
  await writeFile(
    gitignorePath,
    `${content}${suffix}# TOME Asset Forge temporary candidate drafts\n${rule}\n`,
    'utf8',
  );
}

export async function loadForgeProject(targetDir: string, ir: BotIR | null): Promise<ForgeProject> {
  const { absPath } = assertInsideWorkspace(targetDir, FORGE_PROJECT_FILE);
  if (!existsSync(absPath)) {
    return defaultForgeProject(ir);
  }
  try {
    const raw = await readFile(absPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ForgeProject>;
    const scenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
    // Prune drafts whose files no longer exist on disk
    for (const sc of scenes) {
      if (!Array.isArray(sc.drafts)) {
        sc.drafts = [];
        continue;
      }
      const existing: ForgeDraftItem[] = [];
      for (const d of sc.drafts) {
        try {
          const draftRel = `${FORGE_DRAFTS_REL}/${sanitizeId(sc.id)}/${sanitizeDraftFilename(d.filename)}`;
          const checked = assertInsideWorkspace(targetDir, draftRel);
          if (existsSync(checked.absPath)) {
            existing.push(d);
          }
        } catch {
          // drop invalid path entry
        }
      }
      sc.drafts = existing;
    }
    return {
      version: 1,
      globalPositive: typeof parsed.globalPositive === 'string' ? parsed.globalPositive : '',
      globalSuffix: typeof parsed.globalSuffix === 'string' ? parsed.globalSuffix : '',
      globalNegative: typeof parsed.globalNegative === 'string' ? parsed.globalNegative : '',
      chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
      characters: Array.isArray(parsed.characters) ? parsed.characters : [],
      scenes,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return defaultForgeProject(ir);
  }
}

export async function saveForgeProject(
  targetDir: string,
  project: ForgeProject,
): Promise<ForgeProject> {
  const { absPath } = assertInsideWorkspace(targetDir, FORGE_PROJECT_FILE);
  const next: ForgeProject = {
    version: 1,
    globalPositive: project.globalPositive ?? '',
    globalSuffix: project.globalSuffix ?? '',
    globalNegative: project.globalNegative ?? '',
    chunks: Array.isArray(project.chunks) ? project.chunks : [],
    characters: Array.isArray(project.characters) ? project.characters : [],
    scenes: Array.isArray(project.scenes) ? project.scenes : [],
    updatedAt: new Date().toISOString(),
  };
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  await ensureForgeDraftsGitignored(targetDir).catch(() => {});
  return next;
}

export function resolveDraftFilePath(
  targetDir: string,
  sceneId: string,
  filename: string,
): { absPath: string; relPath: string } {
  const safeScene = sanitizeId(sceneId);
  const safeFile = sanitizeDraftFilename(filename);
  const rel = `${FORGE_DRAFTS_REL}/${safeScene}/${safeFile}`;
  return assertInsideWorkspace(targetDir, rel);
}

export async function saveForgeDraft(
  targetDir: string,
  ir: BotIR | null,
  params: {
    sceneId: string;
    bytes: Uint8Array;
    seed: number;
    modelId: string;
    width: number;
    height: number;
    finalPrompt: string;
  },
): Promise<{ draft: ForgeDraftItem; project: ForgeProject }> {
  const project = await loadForgeProject(targetDir, ir);
  const safeScene = sanitizeId(params.sceneId);
  const id = `d-${Date.now()}-${randomBytes(3).toString('hex')}`;
  const filename = `${id}-${params.seed}.png`;
  const { absPath } = resolveDraftFilePath(targetDir, safeScene, filename);

  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, params.bytes);
  await ensureForgeDraftsGitignored(targetDir).catch(() => {});

  const draft: ForgeDraftItem = {
    id,
    sceneId: safeScene,
    filename,
    seed: params.seed,
    modelId: params.modelId,
    width: params.width,
    height: params.height,
    finalPrompt: params.finalPrompt,
    createdAt: new Date().toISOString(),
  };

  const scene = project.scenes.find((s) => s.id === params.sceneId);
  if (scene) {
    scene.drafts.unshift(draft);
  }
  const saved = await saveForgeProject(targetDir, project);
  return { draft, project: saved };
}

export async function readForgeDraftBytes(
  targetDir: string,
  sceneId: string,
  filename: string,
): Promise<Uint8Array | null> {
  const { absPath } = resolveDraftFilePath(targetDir, sceneId, filename);
  if (!existsSync(absPath)) return null;
  const st = await stat(absPath);
  if (!st.isFile()) return null;
  const buf = await readFile(absPath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export async function deleteForgeDrafts(
  targetDir: string,
  ir: BotIR | null,
  items: Array<{ sceneId: string; filename: string }>,
): Promise<{ deleted: number; project: ForgeProject }> {
  const project = await loadForgeProject(targetDir, ir);
  let deleted = 0;
  const removedKeys = new Set<string>();

  for (const item of items) {
    try {
      const { absPath } = resolveDraftFilePath(targetDir, item.sceneId, item.filename);
      if (existsSync(absPath)) {
        await unlink(absPath);
        deleted++;
      }
      removedKeys.add(`${item.sceneId}::${item.filename}`);
    } catch {
      // skip invalid
    }
  }

  for (const sc of project.scenes) {
    sc.drafts = sc.drafts.filter((d) => !removedKeys.has(`${sc.id}::${d.filename}`));
  }

  const saved = await saveForgeProject(targetDir, project);
  return { deleted, project: saved };
}

export async function promoteForgeDraftToAsset(
  targetDir: string,
  ir: BotIR | null,
  params: {
    sceneId: string;
    draftFilename: string;
    targetFilename: string;
    subdir?: string;
    setAsIcon?: boolean;
    /** Optional client-converted bytes (e.g. WebP from canvas); falls back to raw draft PNG */
    overrideBytes?: Uint8Array;
  },
): Promise<{ relPath: string; project: ForgeProject }> {
  let bytes = params.overrideBytes;
  if (!bytes || bytes.byteLength === 0) {
    const raw = await readForgeDraftBytes(targetDir, params.sceneId, params.draftFilename);
    if (!raw) {
      throw new Error(`Draft "${params.draftFilename}" was not found`);
    }
    bytes = raw;
  }

  const uploaded = await uploadWorkspaceAsset(targetDir, ir, {
    filename: params.targetFilename,
    bytes,
    subdir: params.subdir,
    setAsIcon: params.setAsIcon,
  });

  const project = await loadForgeProject(targetDir, ir);
  const scene = project.scenes.find((s) => s.id === params.sceneId);
  const draft = scene?.drafts.find((d) => d.filename === params.draftFilename);
  if (draft) {
    draft.promotedTo = uploaded.relPath;
  }
  const saved = await saveForgeProject(targetDir, project);
  return { relPath: uploaded.relPath, project: saved };
}
