import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import { parseDocument } from 'yaml';
import { normalizeRelPath, type BotIR } from '@tome/core';
import { assertInsideWorkspace } from './writeback.js';

export type AssetMediaType = 'image' | 'audio' | 'video' | 'font' | 'other';

export interface StudioAssetItem {
  /** Workspace-relative POSIX path (e.g. "assets/icon/main.png") */
  relPath: string;
  /** Asset identifier used in RisuAI {{img::name}} / {{raw::name}} */
  name: string;
  ext: string;
  kind: string;
  mediaType: AssetMediaType;
  sizeBytes: number;
  isIcon: boolean;
  trackedByManifest: boolean;
  refCount: number;
}

export interface StudioAssetsListResponse {
  iconPath: string | null;
  assets: StudioAssetItem[];
}

const ASSET_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

const IMAGE_EXTS = new Set(['png', 'webp', 'jpg', 'jpeg', 'gif', 'avif', 'bmp', 'svg', 'ico']);
const AUDIO_EXTS = new Set(['mp3', 'ogg', 'wav', 'm4a', 'flac']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov']);
const FONT_EXTS = new Set(['woff', 'woff2', 'ttf', 'otf']);

export function getAssetExt(relPath: string): string {
  const base = path.basename(relPath);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function classifyAssetMediaType(ext: string): AssetMediaType {
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (FONT_EXTS.has(ext)) return 'font';
  return 'other';
}

export function getAssetMimeType(relPath: string): string {
  const ext = getAssetExt(relPath);
  return ASSET_MIME_MAP[ext] ?? 'application/octet-stream';
}

export function getManifestIconPath(ir: BotIR | null): string | null {
  const raw =
    ir?.manifest.kind === 'module'
      ? ir.manifest.module?.icon ?? ir.manifest.assets?.icon
      : ir?.manifest.assets?.icon;
  return raw ? normalizeRelPath(raw) : null;
}

export function isAllowedAssetPath(relPath: string, ir: BotIR | null): boolean {
  const norm = normalizeRelPath(relPath);
  if (norm.startsWith('assets/')) return true;
  const iconPath = getManifestIconPath(ir);
  if (iconPath && norm === iconPath) return true;
  if (ir?.assets.some((a) => normalizeRelPath(a.relPath) === norm)) return true;
  return false;
}

function buildSearchCorpus(ir: BotIR | null): string {
  if (!ir) return '';
  const parts: string[] = [
    ir.card.description,
    ir.card.firstMes,
    ...ir.card.alternateGreetings,
    ir.card.backgroundHTML,
    ...ir.lorebook.entries.map((e) => e.emitted),
    ...ir.regex.map((r) => `${r.in}\n${r.out}`),
  ];
  return parts.join('\n').toLowerCase();
}

function countReferences(corpusLower: string, name: string, relPath: string): number {
  if (!corpusLower || !name) return 0;
  const targets = Array.from(
    new Set([name.toLowerCase(), path.basename(relPath).toLowerCase()].filter((s) => s.length >= 2)),
  );
  let total = 0;
  for (const needle of targets) {
    let idx = 0;
    while ((idx = corpusLower.indexOf(needle, idx)) !== -1) {
      total++;
      idx += needle.length;
    }
  }
  return total;
}

export async function listWorkspaceAssets(
  targetDir: string,
  ir: BotIR | null,
): Promise<StudioAssetsListResponse> {
  const manifestIconRaw =
    ir?.manifest.kind === 'module'
      ? ir.manifest.module?.icon ?? ir.manifest.assets?.icon
      : ir?.manifest.assets?.icon;
  const iconPath = manifestIconRaw ? normalizeRelPath(manifestIconRaw) : null;

  const trackedByPath = new Map<
    string,
    { name: string; ext: string; kind: string; isIcon: boolean }
  >();
  if (ir) {
    for (const a of ir.assets) {
      const rel = normalizeRelPath(a.relPath);
      trackedByPath.set(rel, {
        name: a.name,
        ext: a.ext.toLowerCase(),
        kind: a.kind,
        isIcon: a.kind === 'icon' || rel === iconPath,
      });
    }
  }

  // Also scan assets/**/* on disk so newly added files are always visible
  const diskFiles = new Set<string>(trackedByPath.keys());
  if (iconPath) diskFiles.add(iconPath);
  if (existsSync(path.join(targetDir, 'assets'))) {
    const found = await fg('assets/**/*', {
      cwd: targetDir,
      onlyFiles: true,
      dot: false,
      unique: true,
    });
    for (const f of found) {
      diskFiles.add(normalizeRelPath(f));
    }
  }

  const corpusLower = buildSearchCorpus(ir);
  const items: StudioAssetItem[] = [];

  for (const rel of Array.from(diskFiles).sort((a, b) => a.localeCompare(b))) {
    let absPath: string;
    try {
      absPath = assertInsideWorkspace(targetDir, rel).absPath;
    } catch {
      continue;
    }
    if (!existsSync(absPath)) continue;
    let sizeBytes = 0;
    try {
      const st = await stat(absPath);
      if (!st.isFile()) continue;
      sizeBytes = st.size;
    } catch {
      continue;
    }

    const tracked = trackedByPath.get(rel);
    const ext = tracked?.ext || getAssetExt(rel);
    const stem = path.basename(rel, ext ? `.${ext}` : '');
    const name = tracked?.name || stem;
    const isIcon = Boolean(tracked?.isIcon || (iconPath && rel === iconPath));
    const kind = isIcon ? 'icon' : tracked?.kind || 'other';

    items.push({
      relPath: rel,
      name,
      ext,
      kind,
      mediaType: classifyAssetMediaType(ext),
      sizeBytes,
      isIcon,
      trackedByManifest: Boolean(tracked),
      refCount: isIcon ? 1 : countReferences(corpusLower, name, rel),
    });
  }

  // Sort icon first, then alphabetical by relPath
  items.sort((a, b) => {
    if (a.isIcon !== b.isIcon) return a.isIcon ? -1 : 1;
    return a.relPath.localeCompare(b.relPath);
  });

  return { iconPath, assets: items };
}

function sanitizeAssetFilename(raw: string): string {
  const base = path.basename(raw.trim()).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!base || base === '.' || base === '..') {
    throw new Error('Invalid asset filename');
  }
  return base;
}

function sanitizeSubdir(raw: string | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim().replace(/[<>:"|?*\x00-\x1f]/g, '_'))
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned;
}

async function updateManifestAssets(
  targetDir: string,
  ir: BotIR | null,
  opts: {
    ensureAssetsGlob?: boolean;
    pruneEmptyAssetsGlob?: boolean;
    setIconPath?: string | null;
  },
): Promise<void> {
  const { absPath } = assertInsideWorkspace(targetDir, 'bot.yaml');
  if (!existsSync(absPath)) return;
  const raw = await readFile(absPath, 'utf8');
  const doc = parseDocument(raw);
  let changed = false;

  if (opts.ensureAssetsGlob) {
    const existingFiles = doc.getIn(['assets', 'files']);
    if (!existingFiles) {
      doc.setIn(['assets', 'files'], 'assets/**/*');
      changed = true;
    }
  }

  if (opts.pruneEmptyAssetsGlob) {
    const existingFiles = doc.getIn(['assets', 'files']);
    if (existingFiles === 'assets/**/*') {
      doc.deleteIn(['assets', 'files']);
      changed = true;
    }
  }

  if (opts.setIconPath !== undefined) {
    const isModule = ir?.manifest.kind === 'module' || doc.get('kind') === 'module';
    const keyPath = isModule ? ['module', 'icon'] : ['assets', 'icon'];
    if (opts.setIconPath === null) {
      if (doc.hasIn(keyPath)) {
        doc.deleteIn(keyPath);
        changed = true;
      }
    } else {
      doc.setIn(keyPath, normalizeRelPath(opts.setIconPath));
      changed = true;
    }
  }

  // Clean up empty `assets: {}` map if both icon and files were removed
  const assetsNode = doc.get('assets', true) as { items?: unknown[] } | undefined;
  if (assetsNode && Array.isArray(assetsNode.items) && assetsNode.items.length === 0) {
    doc.delete('assets');
    changed = true;
  }

  if (changed) {
    await writeFile(absPath, doc.toString({ lineWidth: 0 }), 'utf8');
  }
}

export async function uploadWorkspaceAsset(
  targetDir: string,
  ir: BotIR | null,
  req: {
    filename: string;
    bytes: Uint8Array;
    subdir?: string;
    setAsIcon?: boolean;
    replacePath?: string;
  },
): Promise<{ relPath: string }> {
  if (!req.bytes || req.bytes.byteLength === 0) {
    throw new Error('Uploaded asset is empty');
  }

  let relTarget: string;
  if (req.replacePath?.trim()) {
    const checked = assertInsideWorkspace(targetDir, req.replacePath.trim());
    if (!isAllowedAssetPath(checked.relPath, ir)) {
      throw new Error(`Refusing to overwrite non-asset file "${checked.relPath}"`);
    }
    relTarget = checked.relPath;
  } else {
    const safeFile = sanitizeAssetFilename(req.filename);
    const sub = sanitizeSubdir(req.subdir);
    const baseDir = sub ? `assets/${sub}` : 'assets';
    let candidate = `${baseDir}/${safeFile}`;

    // Avoid silently overwriting an unrelated file unless replacing
    const ext = getAssetExt(safeFile);
    const stem = ext ? safeFile.slice(0, -(ext.length + 1)) : safeFile;
    let suffix = 2;
    while (existsSync(assertInsideWorkspace(targetDir, candidate).absPath) && suffix < 1000) {
      candidate = ext ? `${baseDir}/${stem}-${suffix}.${ext}` : `${baseDir}/${stem}-${suffix}`;
      suffix++;
    }
    relTarget = candidate;
  }

  const { absPath, relPath } = assertInsideWorkspace(targetDir, relTarget);
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, req.bytes);

  await updateManifestAssets(targetDir, ir, {
    ensureAssetsGlob: !req.setAsIcon || relPath.startsWith('assets/'),
    setIconPath: req.setAsIcon ? relPath : undefined,
  });

  return { relPath };
}

export async function setWorkspaceIcon(
  targetDir: string,
  ir: BotIR | null,
  relPathInput: string,
): Promise<{ iconPath: string }> {
  const { absPath, relPath } = assertInsideWorkspace(targetDir, relPathInput);
  if (!existsSync(absPath)) {
    throw new Error(`Asset "${relPath}" does not exist`);
  }
  await updateManifestAssets(targetDir, ir, { setIconPath: relPath });
  return { iconPath: relPath };
}

export async function renameWorkspaceAsset(
  targetDir: string,
  ir: BotIR | null,
  fromPathInput: string,
  newFilenameInput: string,
): Promise<{ fromPath: string; toPath: string }> {
  const from = assertInsideWorkspace(targetDir, fromPathInput);
  if (!isAllowedAssetPath(from.relPath, ir)) {
    throw new Error(`Refusing to rename non-asset file "${from.relPath}"`);
  }
  if (!existsSync(from.absPath)) {
    throw new Error(`Asset "${from.relPath}" does not exist`);
  }
  const safeNew = sanitizeAssetFilename(newFilenameInput);
  const parentDir = path.posix.dirname(from.relPath);
  const toRel = parentDir === '.' ? safeNew : `${parentDir}/${safeNew}`;
  const to = assertInsideWorkspace(targetDir, toRel);

  if (to.relPath === from.relPath) {
    return { fromPath: from.relPath, toPath: to.relPath };
  }
  if (existsSync(to.absPath)) {
    throw new Error(`Target file "${to.relPath}" already exists`);
  }

  await rename(from.absPath, to.absPath);

  const currentIcon =
    ir?.manifest.kind === 'module'
      ? ir.manifest.module?.icon ?? ir.manifest.assets?.icon
      : ir?.manifest.assets?.icon;
  if (currentIcon && normalizeRelPath(currentIcon) === from.relPath) {
    await updateManifestAssets(targetDir, ir, { setIconPath: to.relPath });
  }

  return { fromPath: from.relPath, toPath: to.relPath };
}

export async function deleteWorkspaceAssets(
  targetDir: string,
  ir: BotIR | null,
  pathsInput: string[],
): Promise<{ deleted: string[] }> {
  const trackedSet = new Set((ir?.assets ?? []).map((a) => normalizeRelPath(a.relPath)));
  const currentIconRaw =
    ir?.manifest.kind === 'module'
      ? ir.manifest.module?.icon ?? ir.manifest.assets?.icon
      : ir?.manifest.assets?.icon;
  const currentIcon = currentIconRaw ? normalizeRelPath(currentIconRaw) : null;

  const deleted: string[] = [];
  let deletedIcon = false;

  for (const rawPath of pathsInput) {
    const { absPath, relPath } = assertInsideWorkspace(targetDir, rawPath);
    if (!relPath.startsWith('assets/') && !trackedSet.has(relPath) && relPath !== currentIcon) {
      throw new Error(`Refusing to delete non-asset file "${relPath}"`);
    }
    if (!existsSync(absPath)) continue;
    await unlink(absPath);
    deleted.push(relPath);
    if (currentIcon && relPath === currentIcon) {
      deletedIcon = true;
    }
  }

  let hasRemainingAssets = false;
  if (existsSync(path.join(targetDir, 'assets'))) {
    const remaining = await fg('assets/**/*', {
      cwd: targetDir,
      onlyFiles: true,
      dot: false,
      unique: true,
    });
    hasRemainingAssets = remaining.length > 0;
  }

  if (deletedIcon || !hasRemainingAssets) {
    await updateManifestAssets(targetDir, ir, {
      setIconPath: deletedIcon ? null : undefined,
      pruneEmptyAssetsGlob: !hasRemainingAssets,
    });
  }

  return { deleted };
}
