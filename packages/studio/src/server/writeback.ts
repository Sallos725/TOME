import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import { parseDocument, stringify } from 'yaml';
import {
  canonicalizeMetaKey,
  compareCodePoint,
  normalizeRelPath,
  type BotIR,
  type EntryIR,
  type SourceManifestSpec,
} from '@tome/core';
import type {
  CreateAdrRequest,
  CreateEntryRequest,
  CreateGreetingRequest,
  SaveCardMetaRequest,
  SaveEntryRequest,
  StudioGovernanceDocs,
} from './types.js';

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

/**
 * Surgically updates `card.*` metadata inside `bot.yaml` while preserving all YAML comments,
 * formatting, and unrelated manifest sections.
 */
export async function saveCardMetaWriteback(
  targetDir: string,
  req: SaveCardMetaRequest,
): Promise<{ path: string }> {
  if (!req.name || req.name.trim().length === 0) {
    throw new Error('card.name must be non-empty');
  }
  const { absPath, relPath } = assertInsideWorkspace(targetDir, 'bot.yaml');
  const raw = await readFile(absPath, 'utf8');
  const doc = parseDocument(raw);

  doc.setIn(['card', 'name'], req.name.trim());
  if (req.nickname !== undefined) {
    if (req.nickname.trim().length > 0) doc.setIn(['card', 'nickname'], req.nickname.trim());
    else doc.deleteIn(['card', 'nickname']);
  }
  if (req.version !== undefined) {
    if (req.version.trim().length > 0) doc.setIn(['card', 'version'], req.version.trim());
    else doc.deleteIn(['card', 'version']);
  }
  if (req.creator !== undefined) {
    if (req.creator.trim().length > 0) doc.setIn(['card', 'creator'], req.creator.trim());
    else doc.deleteIn(['card', 'creator']);
  }
  if (req.tags !== undefined) {
    const cleanTags = req.tags.map((s) => s.trim()).filter((s) => s.length > 0);
    doc.setIn(['card', 'tags'], cleanTags);
  }

  await writeFile(absPath, doc.toString({ lineWidth: 0 }), 'utf8');
  return { path: relPath };
}

/**
 * Creates a new greeting file inside the directory of configured `card.greetings.files`.
 */
export async function createGreetingWriteback(
  targetDir: string,
  ir: BotIR,
  existingGreetingFiles: string[],
  req: CreateGreetingRequest,
): Promise<{ path: string }> {
  const safeName = req.filename.trim();
  if (!safeName || safeName.includes('/') || safeName.includes('\\') || safeName.includes('..')) {
    throw new Error('Greeting filename must be a single filename (e.g. 07.md)');
  }
  const finalName = safeName.endsWith('.md') ? safeName : `${safeName}.md`;

  let dir = 'bot/first_messages';
  if (existingGreetingFiles.length > 0) {
    const first = existingGreetingFiles[0]!;
    dir = first.includes('/') ? first.slice(0, first.lastIndexOf('/')) : '.';
  } else if (ir.manifest.card.greetings) {
    const firstPat = Array.isArray(ir.manifest.card.greetings.files)
      ? ir.manifest.card.greetings.files[0]!
      : ir.manifest.card.greetings.files;
    const norm = normalizeRelPath(firstPat);
    if (norm.includes('/')) {
      dir = norm.slice(0, norm.lastIndexOf('/')).replace(/\*.*$/, '').replace(/\/$/, '') || '.';
    }
  }

  const relTarget = dir === '.' ? finalName : `${dir}/${finalName}`;
  const { absPath, relPath } = assertInsideWorkspace(targetDir, relTarget);
  if (existsSync(absPath)) {
    throw new Error(`Greeting file "${relPath}" already exists`);
  }
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, req.content, 'utf8');
  return { path: relPath };
}

/**
 * Deletes an entry safely: removes the file for `frontmatter` sources, or surgically removes
 * ONLY the `origin.startLine..endLine` block for `heading-blocks` sources.
 */
export async function deleteEntryWriteback(
  targetDir: string,
  ir: BotIR,
  uid: string,
): Promise<{ path: string; deletedFile: boolean }> {
  const entry = ir.lorebook.entries.find((e) => e.uid === uid);
  if (!entry) throw new Error(`Entry "${uid}" not found`);
  if (entry.isSlot) throw new Error('Custom slots cannot be deleted from here; edit bot.yaml');
  const source = ir.manifest.sources.find((s) => s.id === entry.sourceId);
  if (!source) throw new Error(`Source "${entry.sourceId}" not found`);

  const { absPath, relPath } = assertInsideWorkspace(targetDir, entry.origin.file);
  if (source.format === 'frontmatter') {
    await unlink(absPath);
    return { path: relPath, deletedFile: true };
  }

  if (source.format === 'heading-blocks') {
    const raw = await readFile(absPath, 'utf8');
    const eol = detectEol(raw);
    const lines = raw.split(/\r?\n/);
    const startIdx = entry.origin.startLine - 1;
    let endIdx = entry.origin.endLine - 1;
    // Also remove one trailing blank separator line if present
    if (endIdx + 1 < lines.length && lines[endIdx + 1]!.trim().length === 0) {
      endIdx++;
    }
    const remaining = [...lines.slice(0, startIdx), ...lines.slice(endIdx + 1)];
    await writeFile(absPath, remaining.join(eol), 'utf8');
    return { path: relPath, deletedFile: false };
  }

  throw new Error(`Deleting entries from "${source.format}" sources is not supported`);
}

/**
 * Auto-discovers SSOT & governance markdown files (AGENTS.md, docs/adr/*, world/*, README/docs/analysis)
 * inside the target bot repository without touching generated outputs or bot/ lorebook files.
 */
export async function discoverGovernanceDocs(
  targetDir: string,
): Promise<StudioGovernanceDocs> {
  const absTarget = path.resolve(targetDir);
  const found = await fg(
    [
      'AGENTS.md',
      'CLAUDE.md',
      'GEMINI.md',
      'skills.md',
      'SKILLS.md',
      '.agents/skills/**/*.md',
      'skills/**/*.md',
      'docs/skills/**/*.md',
      'README.md',
      'docs/**/*.md',
      'world/**/*.md',
      'analysis/**/*.md',
    ],
    {
      cwd: absTarget,
      dot: true,
      onlyFiles: true,
      unique: true,
      ignore: ['node_modules/**', '.git/**', 'dist/**'],
    },
  );

  const normalized = found.map(normalizeRelPath).sort(compareCodePoint);
  const agentGuides: string[] = [];
  const skillDocs: string[] = [];
  const adrs: string[] = [];
  const worldDocs: string[] = [];
  const otherDocs: string[] = [];

  for (const rel of normalized) {
    if (rel === 'AGENTS.md' || rel === 'CLAUDE.md' || rel === 'GEMINI.md') {
      agentGuides.push(rel);
    } else if (
      rel === 'skills.md' ||
      rel === 'SKILLS.md' ||
      rel.startsWith('.agents/skills/') ||
      rel.startsWith('skills/') ||
      rel.startsWith('docs/skills/')
    ) {
      skillDocs.push(rel);
    } else if (rel.startsWith('docs/adr/')) {
      adrs.push(rel);
    } else if (rel.startsWith('world/')) {
      worldDocs.push(rel);
    } else {
      otherDocs.push(rel);
    }
  }

  return { agentGuides, skillDocs, adrs, worldDocs, otherDocs };
}

function slugifyTitle(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9가-힣\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
  return ascii.length > 0 ? ascii.slice(0, 48) : 'decision';
}

/**
 * Creates a new sequentially numbered ADR (`docs/adr/NNNN-<slug>.md`) and updates `docs/adr/README.md`.
 */
export async function createAdrWriteback(
  targetDir: string,
  req: CreateAdrRequest,
): Promise<{ path: string; id: string }> {
  const title = req.title.trim();
  if (!title) throw new Error('ADR title must be non-empty');

  const adrDir = path.join(path.resolve(targetDir), 'docs', 'adr');
  await mkdir(adrDir, { recursive: true });

  let maxNum = 0;
  try {
    const files = await readdir(adrDir);
    for (const f of files) {
      const m = /^(\d{4})-.*\.md$/.exec(f);
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
  } catch {
    // fresh directory
  }

  const nextId = String(maxNum + 1).padStart(4, '0');
  const slug = req.slug?.trim() ? slugifyTitle(req.slug) : slugifyTitle(title);
  const filename = `${nextId}-${slug}.md`;
  const relPath = `docs/adr/${filename}`;
  const { absPath } = assertInsideWorkspace(targetDir, relPath);

  const today = new Date().toISOString().slice(0, 10);
  const content = `# ADR-${nextId}: ${title}

- **상태**: Proposed
- **날짜**: ${today}

## Context

${req.context?.trim() || '이 결정이 필요한 배경과 제약 조건을 기록하세요.'}

## Decision

${req.decision?.trim() || '선택한 설계·세계관·규칙 결정을 구체적으로 기술하세요.'}

## Consequences

- **장점**:
- **트레이드오프 / 주의사항**:
`;

  await writeFile(absPath, content, 'utf8');

  // Keep docs/adr/README.md index in sync
  const indexPath = path.join(adrDir, 'README.md');
  if (!existsSync(indexPath)) {
    const initIndex = `# Architecture & Design Decision Records (ADRs)

이 프로젝트의 주요 설계 및 세계관 결정을 기록합니다.

| ID | 제목 | 상태 | 날짜 |
| --- | --- | --- | --- |
| [${nextId}](./${filename}) | ${title} | Proposed | ${today} |
`;
    await writeFile(indexPath, initIndex, 'utf8');
  } else {
    const existing = await readFile(indexPath, 'utf8');
    const row = `| [${nextId}](./${filename}) | ${title} | Proposed | ${today} |`;
    const updated = `${existing.trimEnd()}\n${row}\n`;
    await writeFile(indexPath, updated, 'utf8');
  }

  return { path: relPath, id: nextId };
}

/**
 * Scaffolds a TOME-compatible `AGENTS.md` in the target bot repository if one does not exist.
 */
export async function createAgentsGuideWriteback(
  targetDir: string,
  ir: BotIR | null,
): Promise<{ path: string }> {
  const { absPath, relPath } = assertInsideWorkspace(targetDir, 'AGENTS.md');
  if (existsSync(absPath)) {
    throw new Error('AGENTS.md already exists in this workspace');
  }

  const botName = ir?.card.name ?? 'RisuAI Bot Project';
  const foldersList =
    ir && ir.lorebook.folders.length > 0
      ? ir.lorebook.folders.map((f) => `- \`${f.id}\`: ${f.name}`).join('\n')
      : '- `bot.yaml`에 정의된 폴더 구조를 따릅니다.';

  const content = `# AGENTS.md — ${botName}

이 문서는 이 봇 저장소에서 작업하는 사람과 AI 에이전트(외부 CLI·향후 TOME AI API 포함)가 반드시 따라야 하는 단일 작업 지침서입니다.

## 1. SSOT 원칙
- **Git 마크다운과 \`bot.yaml\`이 유일한 진실의 원천(SSOT)**입니다.
- 세계관 설정집(\`world/\`), 의사결정 기록(\`docs/adr/\`), 로어북 소스(\`bot/\`) 간 정합성을 항상 유지합니다.
- 중대한 세계관·토글·HUD·규칙 변경 시 반드시 \`docs/adr/NNNN-제목.md\`로 ADR을 기록합니다.

## 2. 폴더 및 로어북 구조
${foldersList}

## 3. TOME 검증 & 빌드 루프
수정 후에는 반드시 아래 명령으로 정합성을 검증합니다.

\`\`\`bash
tome check --json
tome probe "테스트 문장"
tome build
\`\`\`

## 4. 작성 & 커밋 규칙
- RisuAI CBS(\`{{#when}}...{{/when}}\`), 데코레이터(\`@@depth 0\` 등 본문 최상단), 정규식(\`flag\` 단수) 문법을 준수합니다.
- 변경 사항은 작고 원자적인 Git 커밋으로 분리합니다.
- API 키나 개인 비밀값은 절대 이 저장소에 기록하지 않습니다.
`;

  await writeFile(absPath, content, 'utf8');
  return { path: relPath };
}

/**
 * Scaffolds a project-local `skills.md` reference guide for RisuAI authoring conventions.
 */
export async function createSkillsDocWriteback(
  targetDir: string,
  ir: BotIR | null,
): Promise<{ path: string }> {
  const { absPath, relPath } = assertInsideWorkspace(targetDir, 'skills.md');
  if (existsSync(absPath)) {
    throw new Error('skills.md already exists in this workspace');
  }
  const botName = ir?.card.name ?? 'RisuAI Bot';
  const content = `# skills.md — ${botName} 제작 스킬 · 문법 체크리스트

이 문서는 AI 제작 어시스턴트와 작성자가 RisuAI 봇 문법과 스타일 규칙을 일관되게 따르기 위한 프로젝트 로컬 스킬 문서입니다.

## 1. 로어북 & 데코레이터
- 데코레이터(\`@@depth 0\`, \`@@role system\`, \`@@dont_activate\` 등)는 반드시 본문 최상단에 연속으로 배치합니다.
- 키가 비어 있고 \`alwaysActive: false\`인 항목은 RisuAI가 아예 검사하지 않으므로 \`@@activate\`를 넣어도 발동하지 않습니다.
- 1글자 키는 오발동 위험이 높으므로 피합니다.

## 2. CBS 문법
- 조건문은 \`{{#when::...}}...{{:else}}...{{/when}}\`을 사용합니다(\`#if\` 지원 중단).
- 여러 줄 블록에서 \`{{:else}}\`는 반드시 단독 줄에 씁니다.
- \`{{// 주석}}\`, \`{{:}}\`, \`{{func::}}\`는 RisuAI에서 동작하지 않으므로 사용하지 않습니다.
- 토글 참조: \`{{#when::토글키::tis::0}}...{{/when}}\` 또는 \`{{getglobalvar::toggle_토글키}}\`.

## 3. 정규식 & HTML/CSS
- 정규식 플래그 필드명은 단수 \`flag\`이며, 요청 수정 타입은 \`editprocess\`입니다.
- CSS에서 \`:root\`, \`html\`, \`body\` 선택자는 RisuAI가 차단하므로 최상위 래퍼 클래스에 CSS 변수를 선언합니다.
- \`<style>\` 블록 안에 CSS 문법 오류가 하나라도 있으면 해당 블록 전체가 버려집니다.
`;
  await writeFile(absPath, content, 'utf8');
  return { path: relPath };
}

export interface AiContextOptions {
  includeAgents?: boolean;
  includeSkills?: boolean;
  includeAdrs?: boolean;
  includeWorld?: boolean;
  activeFilePath?: string;
}

/**
 * Builds a clean Markdown AI Context Bundle combining AGENTS.md, skills.md, active ADRs,
 * world SSOT docs, and optional active file content.
 */
export async function buildAiContextBundle(
  targetDir: string,
  ir: BotIR | null,
  docs: StudioGovernanceDocs,
  opts: AiContextOptions = {},
): Promise<{ markdown: string; includedFiles: string[] }> {
  const includeAgents = opts.includeAgents ?? true;
  const includeSkills = opts.includeSkills ?? true;
  const includeAdrs = opts.includeAdrs ?? true;
  const includeWorld = opts.includeWorld ?? true;

  const sections: string[] = [];
  const includedFiles: string[] = [];

  if (ir) {
    const assetSummary =
      ir.assets.length > 0
        ? ir.assets
            .slice(0, 150)
            .map((a) => `${a.name} (${a.relPath}${a.kind === 'icon' ? ', ICON' : ''})`)
            .join(', ') + (ir.assets.length > 150 ? ` ... (+${ir.assets.length - 150} more)` : '')
        : '(none)';
    sections.push(
      `# Bot Snapshot: ${ir.card.name}\n` +
        `- ID: \`${ir.manifest.id}\`\n` +
        `- Folders (${ir.lorebook.folders.length}): ${ir.lorebook.folders.map((f) => `${f.id} (${f.name})`).join(', ')}\n` +
        `- Lorebook Entries: ${ir.lorebook.entries.length}\n` +
        `- Toggles: ${ir.toggles.filter((t) => t.key).map((t) => t.key).join(', ') || '(none)'}\n` +
        `- Regex Scripts: ${ir.regex.length}\n` +
        `- Assets (${ir.assets.length}, use {{img::name}} / {{raw::name}}): ${assetSummary}`,
    );
  }

  if (includeAgents) {
    for (const guide of docs.agentGuides) {
      if (guide !== 'AGENTS.md') continue;
      try {
        const { content } = await readWorkspaceTextFile(targetDir, guide);
        includedFiles.push(guide);
        sections.push(`# [${guide}]\n\n${content.trim()}`);
      } catch {
        // ignore
      }
    }
  }

  if (includeSkills && docs.skillDocs.length > 0) {
    for (const sk of docs.skillDocs.slice(0, 6)) {
      try {
        const { content } = await readWorkspaceTextFile(targetDir, sk);
        includedFiles.push(sk);
        const clipped = content.length > 6000 ? `${content.slice(0, 6000)}\n...(truncated)` : content;
        sections.push(`# [Skill: ${sk}]\n\n${clipped.trim()}`);
      } catch {
        // ignore
      }
    }
  }

  if (includeAdrs && docs.adrs.length > 0) {
    const adrSummaries: string[] = [];
    for (const adrPath of docs.adrs) {
      if (adrPath.endsWith('/README.md')) continue;
      try {
        const { content } = await readWorkspaceTextFile(targetDir, adrPath);
        includedFiles.push(adrPath);
        const firstHeading = content.split(/\r?\n/).find((l) => l.startsWith('#')) ?? adrPath;
        adrSummaries.push(`- **${adrPath}**: ${firstHeading.replace(/^#+\s*/, '')}`);
      } catch {
        // ignore
      }
    }
    if (adrSummaries.length > 0) {
      sections.push(`# Active ADRs\n\n${adrSummaries.join('\n')}`);
    }
  }

  if (includeWorld && docs.worldDocs.length > 0) {
    sections.push(
      `# World SSOT Documents\n\n${docs.worldDocs.map((w) => `- \`${w}\``).join('\n')}`,
    );
  }

  if (opts.activeFilePath) {
    try {
      const { path: norm, content } = await readWorkspaceTextFile(targetDir, opts.activeFilePath);
      if (!includedFiles.includes(norm)) includedFiles.push(norm);
      sections.push(`# [Currently Open File: ${norm}]\n\n\`\`\`\n${content}\n\`\`\``);
    } catch {
      // ignore unreadable active file
    }
  }

  return {
    markdown: sections.join('\n\n---\n\n'),
    includedFiles,
  };
}
