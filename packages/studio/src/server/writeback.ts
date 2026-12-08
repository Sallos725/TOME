import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseDocument, stringify } from 'yaml';
import {
  canonicalizeMetaKey,
  normalizeRelPath,
  type BotIR,
  type EntryIR,
  type SourceManifestSpec,
} from '@tome/core';
import type { CreateEntryRequest, SaveEntryRequest } from './types.js';

export function assertInsideWorkspace(
  targetDir: string,
  relPath: string,
): { absPath: string; relPath: string } {
  if (!relPath || relPath.includes('\0')) {
    throw new Error('Invalid relative path');
  }
  const absRoot = path.resolve(targetDir);
  const absPath = path.resolve(absRoot, relPath);
  const relative = path.relative(absRoot, absPath);
  if (relative.startsWith('..') || path.isAbsolute(relative) || relative.length === 0) {
    throw new Error(`Path "${relPath}" escapes workspace directory`);
  }
  return { absPath, relPath: normalizeRelPath(relative) };
}

export async function readWorkspaceTextFile(
  targetDir: string,
  relPath: string,
): Promise<{ path: string; content: string }> {
  const { absPath, relPath: norm } = assertInsideWorkspace(targetDir, relPath);
  const content = await readFile(absPath, 'utf8');
  return { path: norm, content };
}

export async function writeWorkspaceTextFile(
  targetDir: string,
  relPath: string,
  content: string,
): Promise<{ path: string; bytes: number }> {
  const { absPath, relPath: norm } = assertInsideWorkspace(targetDir, relPath);
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, content, 'utf8');
  return { path: norm, bytes: Buffer.byteLength(content, 'utf8') };
}

function detectEol(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isForcedByManifest(entry: EntryIR, field: keyof EntryIR): boolean {
  const layer = entry.provenance[field]?.layer;
  return layer === 'sourceForce' || layer === 'ruleForce';
}

/**
 * Surgically patches a frontmatter Markdown entry while preserving YAML comments,
 * custom metadata keys, and original EOL style.
 */
async function patchFrontmatterEntry(
  targetDir: string,
  entry: EntryIR,
  patch: SaveEntryRequest,
): Promise<string> {
  const { absPath, relPath } = assertInsideWorkspace(targetDir, entry.origin.file);
  const raw = await readFile(absPath, 'utf8');
  const eol = detectEol(raw);
  const lines = raw.split(/\r?\n/);

  let fmText = '';
  let hasFm = false;
  if (lines.length > 0 && /^---[ \t]*$/.test(lines[0]!)) {
    for (let i = 1; i < lines.length; i++) {
      if (/^---[ \t]*$/.test(lines[i]!)) {
        fmText = lines.slice(1, i).join('\n');
        hasFm = true;
        break;
      }
    }
  }

  const doc = parseDocument(hasFm ? fmText : '{}');

  if (patch.title !== undefined && patch.title !== entry.title && !isForcedByManifest(entry, 'title')) {
    doc.set('name', patch.title);
  }
  if (patch.keys !== undefined && !arraysEqual(patch.keys, entry.keys) && !isForcedByManifest(entry, 'keys')) {
    doc.set('keys', patch.keys);
  }
  if (
    patch.secondaryKeys !== undefined &&
    !arraysEqual(patch.secondaryKeys, entry.secondaryKeys) &&
    !isForcedByManifest(entry, 'secondaryKeys')
  ) {
    if (patch.secondaryKeys.length === 0) doc.delete('secondaryKeys');
    else doc.set('secondaryKeys', patch.secondaryKeys);
  }
  if (
    patch.selective !== undefined &&
    patch.selective !== entry.selective &&
    !isForcedByManifest(entry, 'selective')
  ) {
    doc.set('selective', patch.selective);
  }
  if (
    patch.order !== undefined &&
    patch.order !== entry.order &&
    !isForcedByManifest(entry, 'order')
  ) {
    doc.set('order', patch.order);
  }
  if (
    patch.alwaysActive !== undefined &&
    patch.alwaysActive !== entry.alwaysActive &&
    !isForcedByManifest(entry, 'alwaysActive')
  ) {
    doc.set('alwaysActive', patch.alwaysActive);
  }
  if (
    patch.useRegex !== undefined &&
    patch.useRegex !== entry.useRegex &&
    !isForcedByManifest(entry, 'useRegex')
  ) {
    doc.set('useRegex', patch.useRegex);
  }
  if (
    patch.caseSensitive !== undefined &&
    patch.caseSensitive !== entry.caseSensitive &&
    !isForcedByManifest(entry, 'caseSensitive')
  ) {
    doc.set('caseSensitive', patch.caseSensitive);
  }
  if (patch.toggle !== undefined && patch.toggle !== (entry.toggle ?? '') && !isForcedByManifest(entry, 'toggle')) {
    const trimmed = patch.toggle.trim();
    if (trimmed.length === 0) doc.delete('toggle');
    else doc.set('toggle', trimmed);
  }
  if (patch.folderId !== undefined && patch.folderId !== entry.folderId && entry.provenance.folderId?.layer === 'meta') {
    if (patch.folderId === null) doc.delete('folder');
    else doc.set('folder', patch.folderId);
  }
  if (patch.links !== undefined && !arraysEqual(patch.links, entry.links)) {
    if (patch.links.length === 0) doc.delete('links');
    else doc.set('links', patch.links);
  }

  const nextFm = doc.toString({ lineWidth: 0 }).trimEnd().replace(/\r?\n/g, eol);
  const nextBody = patch.body.replace(/\r?\n/g, eol);
  const finalText = `---${eol}${nextFm}${eol}---${eol}${nextBody}${eol}`;

  await writeFile(absPath, finalText, 'utf8');
  return relPath;
}

/**
 * Surgically patches ONLY `entry.origin.startLine..endLine` inside a `heading-blocks`
 * file, keeping all sibling blocks, comments, and formatting byte-for-byte identical.
 */
async function patchHeadingBlockEntry(
  targetDir: string,
  entry: EntryIR,
  source: SourceManifestSpec,
  patch: SaveEntryRequest,
): Promise<string> {
  const { absPath, relPath } = assertInsideWorkspace(targetDir, entry.origin.file);
  const raw = await readFile(absPath, 'utf8');
  const eol = detectEol(raw);
  const lines = raw.split(/\r?\n/);

  const startIdx = entry.origin.startLine - 1;
  const endIdx = entry.origin.endLine - 1;
  if (startIdx < 0 || endIdx >= lines.length || startIdx > endIdx) {
    throw new Error(`Entry origin span ${entry.origin.startLine}-${entry.origin.endLine} is out of bounds`);
  }

  const blockLines = lines.slice(startIdx, endIdx + 1);
  const headingLine = blockLines[0] ?? '';
  const metaLine = blockLines[1] ?? '';

  // 1. Update heading line only if title changed, preserving ## / ### level
  let nextHeadingLine = headingLine;
  if (patch.title !== undefined && patch.title !== entry.title && !isForcedByManifest(entry, 'title')) {
    const hm = /^(#{2,3}[ \t]+)(.*)$/.exec(headingLine);
    if (hm) {
      const hashes = hm[1]!;
      const oldRawTitle = hm[2]!.trim();
      // Preserve leading rule prefix (e.g. "[01] ", "[SYS-01] ", "EVT-01: ") if the stripped title matched the suffix
      let prefix = '';
      if (oldRawTitle.endsWith(entry.title)) {
        prefix = oldRawTitle.slice(0, oldRawTitle.length - entry.title.length);
      }
      nextHeadingLine = `${hashes}${prefix}${patch.title}`;
    }
  }

  // 2. Surgically update <!-- meta --> comment segments preserving original key casing & separator
  let nextMetaLine = metaLine;
  const mm = /^<!--(\s*)(.*?)(\s*)-->([ \t]*)$/.exec(metaLine);
  if (mm) {
    const inner = mm[2]!;
    interface MetaSeg {
      rawKey: string;
      canonical: string;
      sep: string;
      val: string;
      hasSep: boolean;
    }
    const segs: MetaSeg[] = [];
    for (const part of inner.split('|')) {
      const piece = part.trim();
      if (!piece) continue;
      const kv = /^([^:=]+?)([:=])(.*)$/.exec(piece);
      if (!kv) {
        segs.push({
          rawKey: piece,
          canonical: canonicalizeMetaKey(piece, source.metaAliases),
          sep: '',
          val: '',
          hasSep: false,
        });
      } else {
        segs.push({
          rawKey: kv[1]!.trim(),
          canonical: canonicalizeMetaKey(kv[1]!, source.metaAliases),
          sep: kv[2]!,
          val: kv[3]!.trim(),
          hasSep: true,
        });
      }
    }

    // Reverse alias lookup so newly inserted keys match the source's preferred spelling
    const preferredKeyName = (canonical: string): string => {
      if (source.metaAliases) {
        for (const [alias, target] of Object.entries(source.metaAliases)) {
          if (target === canonical) {
            return alias.replace(/\b\w/g, (c) => c.toUpperCase());
          }
        }
      }
      return canonical;
    };

    const setSeg = (canonical: string, nextVal: string | null) => {
      const idx = segs.findIndex((s) => s.canonical === canonical);
      if (nextVal === null) {
        if (idx !== -1) segs.splice(idx, 1);
        return;
      }
      if (idx !== -1) {
        segs[idx]!.val = nextVal;
        if (!segs[idx]!.hasSep) {
          segs[idx]!.sep = ':';
          segs[idx]!.hasSep = true;
        }
      } else {
        segs.push({
          rawKey: preferredKeyName(canonical),
          canonical,
          sep: canonical === 'toggle' ? '=' : ':',
          val: nextVal,
          hasSep: true,
        });
      }
    };

    if (patch.keys !== undefined && !arraysEqual(patch.keys, entry.keys) && !isForcedByManifest(entry, 'keys')) {
      setSeg('keys', patch.keys.join(', '));
    }
    if (patch.order !== undefined && patch.order !== entry.order && !isForcedByManifest(entry, 'order')) {
      setSeg('order', String(patch.order));
    }
    if (
      patch.alwaysActive !== undefined &&
      patch.alwaysActive !== entry.alwaysActive &&
      !isForcedByManifest(entry, 'alwaysActive')
    ) {
      setSeg('alwaysActive', patch.alwaysActive ? 'true' : 'false');
    }
    if (
      patch.toggle !== undefined &&
      patch.toggle !== (entry.toggle ?? '') &&
      !isForcedByManifest(entry, 'toggle')
    ) {
      const trimmed = patch.toggle.trim();
      setSeg('toggle', trimmed.length > 0 ? trimmed : null);
    }
    if (
      patch.useRegex !== undefined &&
      patch.useRegex !== entry.useRegex &&
      !isForcedByManifest(entry, 'useRegex')
    ) {
      setSeg('useRegex', patch.useRegex ? 'true' : 'false');
    }
    if (
      patch.caseSensitive !== undefined &&
      patch.caseSensitive !== entry.caseSensitive &&
      !isForcedByManifest(entry, 'caseSensitive')
    ) {
      setSeg('caseSensitive', patch.caseSensitive ? 'true' : 'false');
    }

    const renderedSegs = segs.map((s) => {
      if (!s.hasSep) return s.rawKey;
      return s.sep === '=' ? `${s.rawKey}=${s.val}` : `${s.rawKey}: ${s.val}`;
    });
    nextMetaLine = `<!-- ${renderedSegs.join(' | ')} -->${mm[4] ?? ''}`;
  }

  // 3. Find fence boundaries inside blockLines and replace ONLY the body inside the fence
  let fenceOpenLocal = -1;
  let fenceCloseLocal = -1;
  for (let i = 2; i < blockLines.length; i++) {
    if (fenceOpenLocal === -1 && /^```markdown[ \t]*$/.test(blockLines[i]!)) {
      fenceOpenLocal = i;
    } else if (fenceOpenLocal !== -1 && /^```[ \t]*$/.test(blockLines[i]!)) {
      fenceCloseLocal = i;
      break;
    }
  }
  if (fenceOpenLocal === -1 || fenceCloseLocal === -1) {
    throw new Error(`Could not locate \`\`\`markdown fence in block "${entry.title}"`);
  }

  const betweenMetaAndFence = blockLines.slice(2, fenceOpenLocal + 1);
  const newBodyLines = patch.body.length > 0 ? patch.body.split(/\r?\n/) : [];
  const nextBlockLines = [
    nextHeadingLine,
    nextMetaLine,
    ...betweenMetaAndFence,
    ...newBodyLines,
    blockLines[fenceCloseLocal]!,
  ];

  const merged = [
    ...lines.slice(0, startIdx),
    ...nextBlockLines,
    ...lines.slice(endIdx + 1),
  ];

  await writeFile(absPath, merged.join(eol), 'utf8');
  return relPath;
}

async function patchWholeFileEntry(
  targetDir: string,
  entry: EntryIR,
  patch: SaveEntryRequest,
): Promise<string> {
  const { absPath, relPath } = assertInsideWorkspace(targetDir, entry.origin.file);
  const raw = await readFile(absPath, 'utf8');
  const eol = detectEol(raw);
  const lines = raw.split(/\r?\n/);

  // Preserve leading HTML comments that whole-file stripPattern removed
  const leadingComments: string[] = [];
  for (const l of lines) {
    if (/^<!--.*?-->$/.test(l.trim())) {
      leadingComments.push(l);
    } else {
      break;
    }
  }

  const bodyNorm = patch.body.replace(/\r?\n/g, eol);
  const prefix = leadingComments.length > 0 ? `${leadingComments.join(eol)}${eol}` : '';
  await writeFile(absPath, `${prefix}${bodyNorm}${eol}`, 'utf8');
  return relPath;
}

export async function saveEntryWriteback(
  targetDir: string,
  ir: BotIR,
  patch: SaveEntryRequest,
): Promise<{ path: string }> {
  const entry = ir.lorebook.entries.find((e) => e.uid === patch.uid);
  if (!entry) {
    throw new Error(`Entry with uid "${patch.uid}" not found`);
  }
  if (entry.isSlot) {
    throw new Error('Custom folder slots are declared in bot.yaml and cannot be edited as markdown entries');
  }
  const source = ir.manifest.sources.find((s) => s.id === entry.sourceId);
  if (!source) {
    throw new Error(`Source "${entry.sourceId}" not found for entry "${entry.id}"`);
  }

  let writtenPath: string;
  switch (source.format) {
    case 'frontmatter':
      writtenPath = await patchFrontmatterEntry(targetDir, entry, patch);
      break;
    case 'heading-blocks':
      writtenPath = await patchHeadingBlockEntry(targetDir, entry, source, patch);
      break;
    case 'whole-file':
      writtenPath = await patchWholeFileEntry(targetDir, entry, patch);
      break;
  }

  return { path: writtenPath };
}

export async function createEntryWriteback(
  targetDir: string,
  ir: BotIR,
  req: CreateEntryRequest,
): Promise<{ path: string }> {
  const source = ir.manifest.sources.find((s) => s.id === req.sourceId);
  if (!source) {
    throw new Error(`Source "${req.sourceId}" not found in manifest`);
  }
  const { absPath, relPath } = assertInsideWorkspace(targetDir, req.targetFile);

  if (source.format === 'frontmatter') {
    if (existsSync(absPath)) {
      throw new Error(`File "${relPath}" already exists`);
    }
    const fmObj: Record<string, unknown> = {};
    if (req.id && req.id.trim().length > 0) fmObj.id = req.id.trim();
    fmObj.name = req.title.trim();
    if (req.folderId) fmObj.folder = req.folderId;
    fmObj.keys = req.keys;
    fmObj.order = req.order;
    fmObj.alwaysActive = req.alwaysActive;
    if (req.toggle && req.toggle.trim().length > 0) fmObj.toggle = req.toggle.trim();

    const fmStr = stringify(fmObj, { lineWidth: 0 }).trimEnd();
    const content = `---\n${fmStr}\n---\n${req.body}\n`;
    await mkdir(path.dirname(absPath), { recursive: true });
    await writeFile(absPath, content, 'utf8');
    return { path: relPath };
  }

  if (source.format === 'heading-blocks') {
    const keyLabel = source.metaAliases
      ? Object.entries(source.metaAliases).find(([, target]) => target === 'keys')?.[0] ?? 'keys'
      : 'keys';
    const metaParts: string[] = [];
    if (req.keys.length > 0) {
      metaParts.push(`${keyLabel}: ${req.keys.join(', ')}`);
    }
    metaParts.push(`order: ${req.order}`);
    if (req.alwaysActive) metaParts.push('alwaysActive: true');
    if (req.toggle && req.toggle.trim().length > 0) {
      metaParts.push(`toggle=${req.toggle.trim()}`);
    }
    const block = `## ${req.title.trim()}\n<!-- ${metaParts.join(' | ')} -->\n\`\`\`markdown\n${req.body.trim()}\n\`\`\`\n`;

    if (existsSync(absPath)) {
      const existing = await readFile(absPath, 'utf8');
      const eol = detectEol(existing);
      const sep = existing.endsWith('\n') ? eol : `${eol}${eol}`;
      await writeFile(absPath, `${existing}${sep}${block.replace(/\n/g, eol)}`, 'utf8');
    } else {
      await mkdir(path.dirname(absPath), { recursive: true });
      await writeFile(absPath, block, 'utf8');
    }
    return { path: relPath };
  }

  throw new Error(`Creating entries in "${source.format}" sources is not supported`);
}
