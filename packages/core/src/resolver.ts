import picomatch from 'picomatch';
import { parseDecoratorsFromText } from './decorators.js';
import { compileRegexSpec } from './manifest.js';
import { readSourceFile, type RawBlock } from './readers.js';
import {
  applyToggleWrap,
  extractFencedToggles,
  minifyStyleCss,
  parseToggleSyntax,
} from './transforms.js';
import type {
  AssetIR,
  BotIR,
  CardIR,
  EntryFieldsSpec,
  EntryIR,
  FolderIR,
  FolderManifestSpec,
  InternalDiagnostic,
  Manifest,
  ModuleIR,
  Provenance,
  ProvenanceLayer,
  RegexScriptIR,
  SourceManifestSpec,
  SourceRuleSpec,
  SourceSpan,
  TextSourceSpec,
  TriggerIR,
  WorkspaceSnapshot,
} from './types.js';
import {
  comparePaths,
  encodeUidComponent,
  encodeUidPath,
  normalizeRelPath,
  stemOf,
} from './utils.js';
import { parseYamlWithSpans, type YamlLineIndex } from './yaml-ast.js';

const BUILTIN_META_KEYS = new Set<string>([
  'id',
  'name',
  'title',
  'folder',
  'keys',
  'secondaryKeys',
  'selective',
  'order',
  'alwaysActive',
  'useRegex',
  'caseSensitive',
  'toggle',
  'links',
  'lintIgnore',
]);

function resolveFilesForSpec(
  snapshot: WorkspaceSnapshot,
  specId: string,
  patterns: string | string[],
  sort: 'path' | 'name',
): string[] {
  if (snapshot.resolvedGlobs && specId in snapshot.resolvedGlobs) {
    return snapshot.resolvedGlobs[specId]!;
  }
  // In-memory fallback (pure unit tests without CLI glob adapter)
  const pats = (Array.isArray(patterns) ? patterns : [patterns]).map(normalizeRelPath);
  const matchers = pats.map((p) => picomatch(p, { dot: true }));
  const matched = new Set<string>();
  for (const rel of Object.keys(snapshot.files)) {
    const norm = normalizeRelPath(rel);
    if (matchers.some((m) => m(norm))) {
      matched.add(norm);
    }
  }
  return [...matched].sort((a, b) => comparePaths(a, b, sort));
}

function readSnapshotFile(
  snapshot: WorkspaceSnapshot,
  relPath: string,
): string | undefined {
  const norm = normalizeRelPath(relPath);
  if (norm in snapshot.files) return snapshot.files[norm];
  if (relPath in snapshot.files) return snapshot.files[relPath];
  return undefined;
}

function resolveBinaryFilesForSpec(
  snapshot: WorkspaceSnapshot,
  specId: string,
  patterns: string | string[],
  sort: 'path' | 'name',
): string[] {
  if (snapshot.resolvedGlobs && specId in snapshot.resolvedGlobs) {
    return snapshot.resolvedGlobs[specId]!;
  }
  const binMap = snapshot.binaryFiles ?? {};
  const pats = (Array.isArray(patterns) ? patterns : [patterns]).map(normalizeRelPath);
  const matchers = pats.map((p) => picomatch(p, { dot: true }));
  const matched = new Set<string>();
  for (const rel of Object.keys(binMap)) {
    const norm = normalizeRelPath(rel);
    if (matchers.some((m) => m(norm))) {
      matched.add(norm);
    }
  }
  return [...matched].sort((a, b) => comparePaths(a, b, sort));
}

function readSnapshotBinary(
  snapshot: WorkspaceSnapshot,
  relPath: string,
): Uint8Array | undefined {
  const binMap = snapshot.binaryFiles;
  if (!binMap) return undefined;
  const norm = normalizeRelPath(relPath);
  if (norm in binMap) return binMap[norm];
  if (relPath in binMap) return binMap[relPath];
  return undefined;
}

function basenameOf(relPath: string): string {
  const norm = normalizeRelPath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function extOf(relPath: string): string {
  const base = basenameOf(relPath);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return 'png';
  return base.slice(dot + 1).toLowerCase();
}

interface Candidate<T = unknown> {
  value: T;
  provenance: Provenance;
}

function pickWinningField(
  fieldName: string,
  layers: Array<{
    layer: ProvenanceLayer;
    values: EntryFieldsSpec | Record<string, unknown> | undefined;
    sourceId?: string;
    ruleIndex?: number;
    getSpan: (key: string) => SourceSpan | undefined;
  }>,
): Candidate | undefined {
  let winner: Candidate | undefined;
  for (const item of layers) {
    if (!item.values) continue;
    if (Object.prototype.hasOwnProperty.call(item.values, fieldName)) {
      const val = item.values[fieldName];
      if (val !== undefined) {
        winner = {
          value: val,
          provenance: {
            layer: item.layer,
            ...(item.sourceId !== undefined ? { sourceId: item.sourceId } : {}),
            ...(item.ruleIndex !== undefined ? { ruleIndex: item.ruleIndex } : {}),
            span: item.getSpan(fieldName),
          },
        };
      }
    }
  }
  return winner;
}

function coerceInteger(raw: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof raw === 'number') {
    if (Number.isInteger(raw)) return { ok: true, value: raw };
    return { ok: false, error: `Expected integer order, got non-integer number ${raw}` };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isSafeInteger(n)) return { ok: true, value: n };
    }
    return { ok: false, error: `Expected integer order, got "${raw}"` };
  }
  return { ok: false, error: `Expected integer order, got ${typeof raw}` };
}

function coerceBoolean(raw: unknown): { ok: true; value: boolean } | { ok: false; error: string } {
  if (typeof raw === 'boolean') return { ok: true, value: raw };
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'true') return { ok: true, value: true };
    if (lower === 'false') return { ok: true, value: false };
    return { ok: false, error: `Expected boolean true/false, got "${raw}"` };
  }
  return { ok: false, error: `Expected boolean true/false, got ${typeof raw}` };
}

function coerceStringList(
  raw: unknown,
  fieldLabel: string,
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string' && typeof item !== 'number') {
        return {
          ok: false,
          error: `Expected strings in ${fieldLabel} array, got ${typeof item}`,
        };
      }
      const trimmed = String(item).trim();
      if (trimmed.length > 0) out.push(trimmed);
    }
    return { ok: true, value: out };
  }
  if (typeof raw === 'string') {
    if (raw.trim().length === 0) return { ok: true, value: [] };
    return {
      ok: true,
      value: raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    };
  }
  return {
    ok: false,
    error: `Expected string or string[] for ${fieldLabel}, got ${typeof raw}`,
  };
}

function coerceOptionalString(
  raw: unknown,
  fieldLabel: string,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, value: undefined };
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return { ok: true, value: trimmed.length > 0 ? trimmed : undefined };
  }
  return {
    ok: false,
    error: `Expected string for ${fieldLabel}, got ${typeof raw}`,
  };
}

function matchRule(
  rule: SourceRuleSpec,
  block: RawBlock,
): { matched: boolean; titleMatch?: RegExpExecArray | null } {
  if (!rule.when) {
    return { matched: true };
  }

  let titleMatch: RegExpExecArray | null = null;
  if (rule.when.title !== undefined) {
    const compiled = compileRegexSpec(rule.when.title);
    if (!compiled.regex) return { matched: false };
    titleMatch = compiled.regex.exec(block.title);
    if (!titleMatch) return { matched: false };
  }

  if (rule.when.path !== undefined) {
    const pats = Array.isArray(rule.when.path) ? rule.when.path : [rule.when.path];
    const normFile = normalizeRelPath(block.file);
    const pathOk = pats.some((p) => picomatch(normalizeRelPath(p), { dot: true })(normFile));
    if (!pathOk) return { matched: false };
  }

  if (rule.when.meta !== undefined) {
    for (const [mk, spec] of Object.entries(rule.when.meta)) {
      if (!(mk in block.meta) || block.meta[mk] === undefined || block.meta[mk] === null) {
        return { matched: false };
      }
      const compiled = compileRegexSpec(spec);
      if (!compiled.regex) return { matched: false };
      if (!compiled.regex.test(String(block.meta[mk]))) {
        return { matched: false };
      }
    }
  }

  return { matched: true, titleMatch };
}

function resolveTextSource(
  spec: TextSourceSpec | undefined,
  snapshot: WorkspaceSnapshot,
  diagnostics: InternalDiagnostic[],
  manifestSpan: SourceSpan,
  fieldLabel: string,
): { text: string; file?: string } {
  if (spec === undefined) return { text: '' };
  if (typeof spec === 'string') return { text: spec };
  const raw = readSnapshotFile(snapshot, spec.file);
  if (raw === undefined) {
    diagnostics.push({
      code: 'SRC-001',
      severity: 'error',
      message: `Configured input file "${spec.file}" for ${fieldLabel} was not found`,
      file: manifestSpan.file,
      line: manifestSpan.startLine,
      nonSuppressible: true,
    });
    return { text: '', file: spec.file };
  }
  return {
    text: spec.trim ? raw.trim() : raw,
    file: normalizeRelPath(spec.file),
  };
}

export function buildBotIR(
  manifest: Manifest,
  manifestLineIndex: YamlLineIndex,
  snapshot: WorkspaceSnapshot,
): BotIR {
  const diagnostics: InternalDiagnostic[] = [];
  const manifestFile = snapshot.manifestPath;

  // Report any missing inputs explicitly captured by the adapter
  const reportedMissingSpecs = new Set<string>();
  if (snapshot.missingInputs) {
    for (const missing of snapshot.missingInputs) {
      reportedMissingSpecs.add(missing.specId);
      diagnostics.push({
        code: 'SRC-001',
        severity: 'error',
        message: `Configured input (${missing.fieldPath}) matched no readable files: ${missing.patterns.join(', ')}`,
        file: missing.manifestSpan.file,
        line: missing.manifestSpan.startLine,
        nonSuppressible: true,
      });
    }
  }

  // 1. Folders
  const folders: FolderIR[] = [];
  const folderById = new Map<string, { ir: FolderIR; spec: FolderManifestSpec; index: number }>();
  for (let i = 0; i < manifest.folders.length; i++) {
    const f = manifest.folders[i]!;
    const key = f.key ?? `${manifest.id}-${f.id}`;
    const refString = `\uf000folder:${key}`;
    const ir: FolderIR = {
      id: f.id,
      name: f.name,
      key,
      refString,
      span: manifestLineIndex.getSpan(['folders', i]),
    };
    folders.push(ir);
    folderById.set(f.id, { ir, spec: f, index: i });
  }

  // 2. Bucket entries by folderId (or null for ungrouped)
  const folderBuckets = new Map<string | null, EntryIR[]>();
  for (const f of folders) {
    const slotEntries: EntryIR[] = [];
    const fInfo = folderById.get(f.id)!;
    if (fInfo.spec.slots) {
      for (let s = 0; s < fInfo.spec.slots.length; s++) {
        const slotTitle = fInfo.spec.slots[s]!;
        const slotSpan = manifestLineIndex.getSpan(['folders', fInfo.index, 'slots', s]);
        const slotId = `${f.id}-slot-${s + 1}`;
        const slotUid = `slot:${encodeUidComponent(f.id)}:${s}`;
        slotEntries.push({
          id: slotId,
          uid: slotUid,
          title: slotTitle,
          keys: [],
          secondaryKeys: [],
          selective: false,
          order: 100,
          alwaysActive: false,
          useRegex: false,
          caseSensitive: false,
          folderId: f.id,
          links: [],
          meta: {},
          body: '',
          emitted: '',
          sourceMap: [],
          decorators: [],
          origin: slotSpan,
          bodyLines: [],
          provenance: {
            title: { layer: 'folderDefaults', span: slotSpan },
            order: { layer: 'builtin' },
            alwaysActive: { layer: 'builtin' },
            folderId: { layer: 'folderDefaults', span: f.span },
          },
          lintIgnore: [],
          isSlot: true,
        });
      }
    }
    folderBuckets.set(f.id, slotEntries);
  }
  folderBuckets.set(null, []);

  // 3. Process all sources in manifest order
  const globalToggleWrapTest = manifest.transforms?.toggleWrap?.test ?? 'tis::0';
  const globalOuterConditions: Array<{ condition: string; span: SourceSpan }> = (
    manifest.transforms?.toggleWrap?.outer ?? []
  ).map((c, idx) => ({
    condition: c,
    span: manifestLineIndex.getSpan(['transforms', 'toggleWrap', 'outer', idx]),
  }));

  for (let sIdx = 0; sIdx < manifest.sources.length; sIdx++) {
    const src = manifest.sources[sIdx]!;
    const specId = `source:${src.id}`;
    const files = resolveFilesForSpec(snapshot, specId, src.files, src.sort ?? 'path');

    if (files.length === 0) {
      if (!reportedMissingSpecs.has(specId)) {
        const span = manifestLineIndex.getSpan(['sources', sIdx, 'files']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `Source "${src.id}" matched no readable files`,
          file: span.file,
          line: span.startLine,
          nonSuppressible: true,
        });
      }
      continue;
    }

    for (const relFile of files) {
      const raw = readSnapshotFile(snapshot, relFile);
      if (raw === undefined) {
        const span = manifestLineIndex.getSpan(['sources', sIdx, 'files']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `Source file "${relFile}" is missing from workspace snapshot`,
          file: span.file,
          line: span.startLine,
          nonSuppressible: true,
        });
        continue;
      }

      const readRes = readSourceFile(src, relFile, raw);
      diagnostics.push(...readRes.diagnostics);

      for (const block of readRes.blocks) {
        // Match rules
        let matchedRule: SourceRuleSpec | undefined;
        let matchedRuleIndex: number | undefined;
        let titleMatch: RegExpExecArray | null = null;

        if (src.rules && src.rules.length > 0) {
          for (let rIdx = 0; rIdx < src.rules.length; rIdx++) {
            const r = src.rules[rIdx]!;
            const m = matchRule(r, block);
            if (m.matched) {
              matchedRule = r;
              matchedRuleIndex = rIdx;
              titleMatch = m.titleMatch ?? null;
              break;
            }
          }
          if (!matchedRule) {
            const policy = src.unmatched ?? 'error';
            if (policy === 'error') {
              diagnostics.push({
                code: 'SRC-001',
                severity: 'error',
                message: `Block "${block.title}" in source "${src.id}" matched no rule`,
                file: block.origin.file,
                line: block.origin.startLine,
                nonSuppressible: true,
              });
            } else if (policy === 'warn') {
              diagnostics.push({
                code: 'SRC-001',
                severity: 'warn',
                message: `Block "${block.title}" in source "${src.id}" matched no rule (omitted)`,
                file: block.origin.file,
                line: block.origin.startLine,
              });
            }
            continue;
          }
        }

        // Resolve folder: matched rule -> source -> block meta
        let folderId: string | null = null;
        let folderProv: Provenance = { layer: 'builtin' };
        let folderSpanForError: SourceSpan = block.origin;

        if (matchedRule?.folder !== undefined) {
          folderId = matchedRule.folder;
          const sp = manifestLineIndex.getSpan([
            'sources',
            sIdx,
            'rules',
            matchedRuleIndex!,
            'folder',
          ]);
          folderSpanForError = sp;
          folderProv = {
            layer: 'ruleDefaults',
            sourceId: src.id,
            ruleIndex: matchedRuleIndex,
            span: sp,
          };
        } else if (src.folder !== undefined) {
          folderId = src.folder;
          const sp = manifestLineIndex.getSpan(['sources', sIdx, 'folder']);
          folderSpanForError = sp;
          folderProv = {
            layer: 'sourceDefaults',
            sourceId: src.id,
            span: sp,
          };
        } else if (block.meta.folder !== undefined && block.meta.folder !== null) {
          if (typeof block.meta.folder !== 'string' || block.meta.folder.trim().length === 0) {
            const sp = block.metaSpans.folder ?? block.origin;
            diagnostics.push({
              code: 'SRC-002',
              severity: 'error',
              message: `Invalid folder value in metadata of "${block.title}"`,
              file: sp.file,
              line: sp.startLine,
              nonSuppressible: true,
            });
            continue;
          }
          folderId = block.meta.folder.trim();
          const sp = block.metaSpans.folder ?? block.origin;
          folderSpanForError = sp;
          folderProv = { layer: 'meta', sourceId: src.id, span: sp };
        }

        if (folderId !== null && !folderById.has(folderId)) {
          diagnostics.push({
            code: 'MAN-001',
            severity: 'error',
            message: `Unknown folder "${folderId}" referenced by entry "${block.title}"`,
            file: folderSpanForError.file,
            line: folderSpanForError.startLine,
            nonSuppressible: true,
          });
          continue;
        }

        const folderInfo = folderId !== null ? folderById.get(folderId) : undefined;

        // Build field precedence layers
        const layers = [
          {
            layer: 'folderDefaults' as ProvenanceLayer,
            values: folderInfo?.spec.defaults,
            getSpan: (k: string) =>
              folderInfo
                ? manifestLineIndex.getSpan(['folders', folderInfo.index, 'defaults', k])
                : undefined,
          },
          {
            layer: 'sourceDefaults' as ProvenanceLayer,
            values: src.defaults,
            sourceId: src.id,
            getSpan: (k: string) =>
              manifestLineIndex.getSpan(['sources', sIdx, 'defaults', k]),
          },
          {
            layer: 'ruleDefaults' as ProvenanceLayer,
            values: matchedRule?.defaults,
            sourceId: src.id,
            ruleIndex: matchedRuleIndex,
            getSpan: (k: string) =>
              matchedRuleIndex !== undefined
                ? manifestLineIndex.getSpan([
                    'sources',
                    sIdx,
                    'rules',
                    matchedRuleIndex,
                    'defaults',
                    k,
                  ])
                : undefined,
          },
          {
            layer: 'meta' as ProvenanceLayer,
            values: block.meta,
            sourceId: src.id,
            getSpan: (k: string) => block.metaSpans[k] ?? block.origin,
          },
          {
            layer: 'sourceForce' as ProvenanceLayer,
            values: src.force,
            sourceId: src.id,
            getSpan: (k: string) =>
              manifestLineIndex.getSpan(['sources', sIdx, 'force', k]),
          },
          {
            layer: 'ruleForce' as ProvenanceLayer,
            values: matchedRule?.force,
            sourceId: src.id,
            ruleIndex: matchedRuleIndex,
            getSpan: (k: string) =>
              matchedRuleIndex !== undefined
                ? manifestLineIndex.getSpan([
                    'sources',
                    sIdx,
                    'rules',
                    matchedRuleIndex,
                    'force',
                    k,
                  ])
                : undefined,
          },
        ];

        const provenance: Partial<Record<keyof EntryIR, Provenance>> = {
          folderId: folderProv,
        };

        let entryInvalid = false;
        const failField = (span: SourceSpan | undefined, msg: string) => {
          entryInvalid = true;
          const loc = span ?? block.origin;
          diagnostics.push({
            code: 'SRC-002',
            severity: 'error',
            message: msg,
            file: loc.file,
            line: loc.startLine,
            nonSuppressible: true,
          });
        };

        // Title resolution: reader -> meta.title -> rule.title transform -> sourceForce.title -> ruleForce.title
        let title = block.title;
        provenance.title = {
          layer: 'reader',
          sourceId: src.id,
          span: block.titleSpan,
        };
        if (typeof block.meta.title === 'string' && block.meta.title.length > 0) {
          title = block.meta.title;
          provenance.title = {
            layer: 'meta',
            sourceId: src.id,
            span: block.metaSpans.title ?? block.origin,
          };
        }
        if (matchedRule?.title) {
          const tSpec = matchedRule.title;
          const tSpan = manifestLineIndex.getSpan([
            'sources',
            sIdx,
            'rules',
            matchedRuleIndex!,
            'title',
          ]);
          if (tSpec.set !== undefined) {
            title = tSpec.set;
          } else {
            if (tSpec.strip && titleMatch) {
              title = title.slice(0, titleMatch.index) + title.slice(titleMatch.index + titleMatch[0].length);
            }
            if (tSpec.stripPattern) {
              const rx = compileRegexSpec(tSpec.stripPattern);
              if (rx.regex) {
                title = title.replace(rx.regex, '');
              }
            }
            if (tSpec.prefix) title = tSpec.prefix + title;
            if (tSpec.suffix) title = title + tSpec.suffix;
          }
          provenance.title = {
            layer: 'transform',
            sourceId: src.id,
            ruleIndex: matchedRuleIndex,
            span: tSpan,
          };
        }
        if (src.force?.title !== undefined) {
          const sp = manifestLineIndex.getSpan(['sources', sIdx, 'force', 'title']);
          if (typeof src.force.title !== 'string') {
            failField(sp, `force.title must be a string`);
          } else {
            title = src.force.title;
            provenance.title = { layer: 'sourceForce', sourceId: src.id, span: sp };
          }
        }
        if (matchedRule?.force?.title !== undefined) {
          const sp = manifestLineIndex.getSpan([
            'sources',
            sIdx,
            'rules',
            matchedRuleIndex!,
            'force',
            'title',
          ]);
          if (typeof matchedRule.force.title !== 'string') {
            failField(sp, `rule.force.title must be a string`);
          } else {
            title = matchedRule.force.title;
            provenance.title = {
              layer: 'ruleForce',
              sourceId: src.id,
              ruleIndex: matchedRuleIndex,
              span: sp,
            };
          }
        }

        // Order
        let order = 100;
        const orderCand = pickWinningField('order', layers);
        if (orderCand) {
          const coerced = coerceInteger(orderCand.value);
          if (!coerced.ok) {
            failField(orderCand.provenance.span, `Invalid order on "${title}": ${coerced.error}`);
          } else {
            order = coerced.value;
            provenance.order = orderCand.provenance;
          }
        } else {
          provenance.order = { layer: 'builtin' };
        }

        // Boolean flags
        const resolveBool = (
          key: 'alwaysActive' | 'selective' | 'useRegex' | 'caseSensitive',
        ): boolean => {
          const cand = pickWinningField(key, layers);
          if (!cand) {
            provenance[key] = { layer: 'builtin' };
            return false;
          }
          const coerced = coerceBoolean(cand.value);
          if (!coerced.ok) {
            failField(cand.provenance.span, `Invalid ${key} on "${title}": ${coerced.error}`);
            return false;
          }
          provenance[key] = cand.provenance;
          return coerced.value;
        };

        const alwaysActive = resolveBool('alwaysActive');
        const selective = resolveBool('selective');
        const useRegex = resolveBool('useRegex');
        const caseSensitive = resolveBool('caseSensitive');

        // String lists
        const resolveList = (
          key: 'keys' | 'secondaryKeys' | 'links' | 'lintIgnore',
        ): string[] => {
          const cand = pickWinningField(key, layers);
          if (!cand) {
            provenance[key] = { layer: 'builtin' };
            return [];
          }
          const coerced = coerceStringList(cand.value, key);
          if (!coerced.ok) {
            failField(cand.provenance.span, `Invalid ${key} on "${title}": ${coerced.error}`);
            return [];
          }
          provenance[key] = cand.provenance;
          return coerced.value;
        };

        const keys = resolveList('keys');
        const secondaryKeys = resolveList('secondaryKeys');
        const links = resolveList('links');
        const lintIgnore = resolveList('lintIgnore');

        // Toggle
        let toggle: string | undefined;
        let toggleSpan: SourceSpan | undefined;
        const toggleCand = pickWinningField('toggle', layers);
        if (toggleCand) {
          const coerced = coerceOptionalString(toggleCand.value, 'toggle');
          if (!coerced.ok) {
            failField(toggleCand.provenance.span, `Invalid toggle on "${title}": ${coerced.error}`);
          } else {
            toggle = coerced.value;
            toggleSpan = toggleCand.provenance.span;
            provenance.toggle = toggleCand.provenance;
          }
        }

        if (entryInvalid) {
          continue;
        }

        // Preserve custom metadata and warn on unknown keys in heading-blocks
        const customMeta: Record<string, unknown> = {};
        for (const [mk, mv] of Object.entries(block.meta)) {
          if (!BUILTIN_META_KEYS.has(mk)) {
            customMeta[mk] = mv;
            if (block.format === 'heading-blocks' && mv !== '') {
              const sp = block.metaSpans[mk] ?? block.origin;
              diagnostics.push({
                code: 'SRC-003',
                severity: 'warn',
                message: `Unknown metadata key "${mk}" in heading-block "${block.title}"`,
                file: sp.file,
                line: sp.startLine,
              });
            }
          }
        }

        // UID & ID derivation (§4)
        const uid = `${encodeUidComponent(src.id)}:${encodeUidPath(block.file)}:${block.blockIndex}`;
        let id: string;
        if (typeof block.meta.id === 'string' && block.meta.id.trim().length > 0) {
          id = block.meta.id.trim();
          provenance.id = {
            layer: 'meta',
            sourceId: src.id,
            span: block.metaSpans.id ?? block.origin,
          };
        } else if (matchedRule?.id?.fromTitle) {
          const rx = compileRegexSpec(matchedRule.id.fromTitle);
          const m = rx.regex?.exec(block.title);
          if (m && m[1]) {
            id = m[1];
            provenance.id = {
              layer: 'transform',
              sourceId: src.id,
              ruleIndex: matchedRuleIndex,
              span: manifestLineIndex.getSpan([
                'sources',
                sIdx,
                'rules',
                matchedRuleIndex!,
                'id',
                'fromTitle',
              ]),
            };
          } else {
            id = block.format === 'heading-blocks' ? uid : stemOf(block.file);
            provenance.id = { layer: 'reader', sourceId: src.id, span: block.origin };
          }
        } else if (block.format === 'frontmatter' || block.format === 'whole-file') {
          id = stemOf(block.file);
          provenance.id = { layer: 'reader', sourceId: src.id, span: block.origin };
        } else {
          id = uid;
          provenance.id = { layer: 'reader', sourceId: src.id, span: block.origin };
        }

        // Transforms: toggleWrap
        const outerConditions: Array<{ condition: string; span: SourceSpan }> = [
          ...globalOuterConditions,
          ...(folderInfo?.spec.toggleWrap?.outer ?? []).map((c, idx) => ({
            condition: c,
            span: manifestLineIndex.getSpan([
              'folders',
              folderInfo!.index,
              'toggleWrap',
              'outer',
              idx,
            ]),
          })),
          ...(src.toggleWrap?.outer ?? []).map((c, idx) => ({
            condition: c,
            span: manifestLineIndex.getSpan(['sources', sIdx, 'toggleWrap', 'outer', idx]),
          })),
          ...(matchedRule?.toggleWrap?.outer ?? []).map((c, idx) => ({
            condition: c,
            span: manifestLineIndex.getSpan([
              'sources',
              sIdx,
              'rules',
              matchedRuleIndex!,
              'toggleWrap',
              'outer',
              idx,
            ]),
          })),
        ];

        const wrapped = applyToggleWrap({
          body: block.body,
          bodyLines: block.bodyLines,
          toggle,
          toggleSpan,
          test: globalToggleWrapTest,
          outerConditions,
        });

        const parsedDecorators = parseDecoratorsFromText(block.body, block.bodyLines);

        const entry: EntryIR = {
          id,
          uid,
          sourceId: src.id,
          title,
          keys,
          secondaryKeys,
          selective,
          order,
          alwaysActive,
          useRegex,
          caseSensitive,
          folderId,
          ...(toggle !== undefined ? { toggle } : {}),
          links,
          meta: customMeta,
          body: block.body,
          emitted: wrapped.emitted,
          sourceMap: wrapped.sourceMap,
          decorators: parsedDecorators.decorators,
          origin: block.origin,
          bodyLines: block.bodyLines,
          provenance,
          lintIgnore,
        };

        folderBuckets.get(folderId)!.push(entry);
      }
    }
  }

  // Flatten entries in export order: declared folders in order, then ungrouped
  const entries: EntryIR[] = [];
  for (const f of folders) {
    entries.push(...(folderBuckets.get(f.id) ?? []));
  }
  entries.push(...(folderBuckets.get(null) ?? []));

  // Check duplicate entry IDs (MAN-003)
  const seenIds = new Map<string, EntryIR>();
  for (const entry of entries) {
    const prev = seenIds.get(entry.id);
    if (prev) {
      diagnostics.push({
        code: 'MAN-003',
        severity: 'error',
        message: `Duplicate entry id "${entry.id}"`,
        file: entry.origin.file,
        line: entry.origin.startLine,
        entryUid: entry.uid,
        related: [prev.origin],
        nonSuppressible: true,
      });
    } else {
      seenIds.set(entry.id, entry);
    }
  }

  // 4. Card fields
  const descRes = resolveTextSource(
    manifest.card.description,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'description']),
    'card.description',
  );
  const notesRes = resolveTextSource(
    manifest.card.creatorNotes,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'creatorNotes']),
    'card.creatorNotes',
  );
  const defVarsRes = resolveTextSource(
    manifest.card.defaultVariables,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'defaultVariables']),
    'card.defaultVariables',
  );
  const sysPromptRes = resolveTextSource(
    manifest.card.systemPrompt,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'systemPrompt']),
    'card.systemPrompt',
  );
  const phiRes = resolveTextSource(
    manifest.card.postHistoryInstructions,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'postHistoryInstructions']),
    'card.postHistoryInstructions',
  );
  const persRes = resolveTextSource(
    manifest.card.personality,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'personality']),
    'card.personality',
  );
  const scenRes = resolveTextSource(
    manifest.card.scenario,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'scenario']),
    'card.scenario',
  );
  const mesExRes = resolveTextSource(
    manifest.card.exampleMessages,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'exampleMessages']),
    'card.exampleMessages',
  );
  const addTextRes = resolveTextSource(
    manifest.card.additionalText,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'additionalText']),
    'card.additionalText',
  );
  const virtScriptRes = resolveTextSource(
    manifest.card.virtualscript,
    snapshot,
    diagnostics,
    manifestLineIndex.getSpan(['card', 'virtualscript']),
    'card.virtualscript',
  );

  // Greetings
  const greetings: string[] = [];
  const greetingSpans: SourceSpan[] = [];
  if (manifest.card.greetings) {
    const gFiles = resolveFilesForSpec(
      snapshot,
      'card.greetings',
      manifest.card.greetings.files,
      manifest.card.greetings.sort ?? 'path',
    );
    if (gFiles.length === 0) {
      if (!reportedMissingSpecs.has('card.greetings')) {
        const sp = manifestLineIndex.getSpan(['card', 'greetings', 'files']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `card.greetings.files matched no readable files`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    } else {
      const stripRx = manifest.card.greetings.stripPattern
        ? compileRegexSpec(manifest.card.greetings.stripPattern).regex
        : null;
      const shouldTrim = manifest.card.greetings.trim ?? false;
      for (const gf of gFiles) {
        const raw = readSnapshotFile(snapshot, gf) ?? '';
        let text = stripRx ? raw.replace(stripRx, '') : raw;
        if (shouldTrim) text = text.trim();
        greetings.push(text);
        greetingSpans.push({
          file: gf,
          startLine: 1,
          endLine: Math.max(1, raw.split(/\r?\n/).length),
        });
      }
    }
  }

  // Toggles
  let togglesRaw = '';
  let togglesFile: string | undefined;
  let togglesStartLine = 1;
  if (manifest.card.toggles !== undefined) {
    if (typeof manifest.card.toggles === 'string') {
      togglesRaw = manifest.card.toggles.trim();
      togglesFile = manifestFile;
      togglesStartLine = manifestLineIndex.getSpan(['card', 'toggles']).startLine;
    } else {
      const raw = readSnapshotFile(snapshot, manifest.card.toggles.file);
      if (raw === undefined) {
        if (!reportedMissingSpecs.has('card.toggles')) {
          const sp = manifestLineIndex.getSpan(['card', 'toggles', 'file']);
          diagnostics.push({
            code: 'SRC-001',
            severity: 'error',
            message: `Configured toggles file "${manifest.card.toggles.file}" was not found`,
            file: sp.file,
            line: sp.startLine,
            nonSuppressible: true,
          });
        }
      } else {
        togglesFile = normalizeRelPath(manifest.card.toggles.file);
        const extracted = extractFencedToggles(raw, manifest.card.toggles.fence);
        togglesRaw = extracted.raw;
        togglesStartLine = extracted.startLine;
      }
    }
  }

  const parsedToggles = parseToggleSyntax(
    togglesRaw,
    togglesFile ?? manifestFile,
    togglesStartLine,
  );
  diagnostics.push(...parsedToggles.diagnostics);

  // Style CSS
  let backgroundHTML = '';
  if (manifest.card.style) {
    const styleFiles = resolveFilesForSpec(
      snapshot,
      'card.style',
      manifest.card.style.files,
      'path',
    );
    if (styleFiles.length === 0) {
      if (!reportedMissingSpecs.has('card.style')) {
        const sp = manifestLineIndex.getSpan(['card', 'style', 'files']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `card.style.files matched no readable files`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    } else {
      const combinedCss = styleFiles
        .map((sf) => readSnapshotFile(snapshot, sf) ?? '')
        .join('\n');
      backgroundHTML = minifyStyleCss(combinedCss, manifest.card.style.minify ?? 'none');
    }
  }

  // 5. Regex scripts
  const regexScripts: RegexScriptIR[] = [];
  for (let i = 0; i < manifest.scripts.length; i++) {
    const scSpec = manifest.scripts[i]!;
    const specId = `scripts:${i}`;
    const scFiles = resolveFilesForSpec(
      snapshot,
      specId,
      scSpec.files,
      scSpec.sort ?? 'path',
    );
    if (scFiles.length === 0) {
      if (!reportedMissingSpecs.has(specId)) {
        const sp = manifestLineIndex.getSpan(['scripts', i, 'files']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `scripts[${i}].files matched no readable files`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
      continue;
    }

    for (const sf of scFiles) {
      const raw = readSnapshotFile(snapshot, sf);
      if (raw === undefined) continue;
      const parsed = parseYamlWithSpans(raw, sf);
      if (parsed.errors.length > 0) {
        for (const err of parsed.errors) {
          diagnostics.push({
            code: 'RGX-002',
            severity: 'error',
            message: `YAML error in regex script file "${sf}": ${err.message}`,
            file: sf,
            line: err.line,
            column: err.column,
            nonSuppressible: true,
          });
        }
        continue;
      }
      if (!Array.isArray(parsed.value)) {
        diagnostics.push({
          code: 'RGX-002',
          severity: 'error',
          message: `Regex script file "${sf}" must contain a YAML array`,
          file: sf,
          line: 1,
          nonSuppressible: true,
        });
        continue;
      }
      for (let j = 0; j < parsed.value.length; j++) {
        const item = parsed.value[j];
        const itemSpan = parsed.lineIndex.getSpan([j]);
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          diagnostics.push({
            code: 'RGX-002',
            severity: 'error',
            message: `Regex script item #${j} in "${sf}" must be a mapping`,
            file: sf,
            line: itemSpan.startLine,
            nonSuppressible: true,
          });
          continue;
        }
        const rec = item as Record<string, unknown>;
        if ('flags' in rec) {
          const flSpan = parsed.lineIndex.getSpan([j, 'flags']);
          diagnostics.push({
            code: 'RGX-002',
            severity: 'error',
            message: `Regex script uses plural "flags" field; RisuAI requires singular "flag"`,
            file: sf,
            line: flSpan.startLine,
          });
        }
        regexScripts.push({
          comment: typeof rec.comment === 'string' ? rec.comment : '',
          in: typeof rec.in === 'string' ? rec.in : '',
          out: typeof rec.out === 'string' ? rec.out : '',
          type: typeof rec.type === 'string' ? rec.type : '',
          ...(typeof rec.flag === 'string' ? { flag: rec.flag } : {}),
          ...(typeof rec.ableFlag === 'boolean' ? { ableFlag: rec.ableFlag } : {}),
          origin: itemSpan,
        });
      }
    }
  }

  // 6. Triggers (Lua / V2 passthrough)
  const triggers: TriggerIR[] = [];
  if (manifest.triggers?.lua) {
    const luaFiles = resolveFilesForSpec(
      snapshot,
      'triggers.lua',
      manifest.triggers.lua.files,
      manifest.triggers.lua.sort ?? 'path',
    );
    if (luaFiles.length === 0) {
      if (!reportedMissingSpecs.has('triggers.lua')) {
        const sp = manifestLineIndex.getSpan(['triggers', 'lua', 'files']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `triggers.lua.files matched no readable files`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    } else {
      const joined = luaFiles
        .map((lf) => readSnapshotFile(snapshot, lf) ?? '')
        .join(manifest.triggers.lua.join ?? '\n\n');
      triggers.push({
        comment: '',
        type: 'start',
        conditions: [],
        effect: [{ type: 'triggerlua', code: joined }],
        origin: { file: luaFiles[0]!, startLine: 1, endLine: 1 },
      });
    }
  }
  if (manifest.triggers?.v2) {
    const rawV2 = readSnapshotFile(snapshot, manifest.triggers.v2.file);
    if (rawV2 === undefined) {
      if (!reportedMissingSpecs.has('triggers.v2')) {
        const sp = manifestLineIndex.getSpan(['triggers', 'v2', 'file']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `Configured triggers.v2 file "${manifest.triggers.v2.file}" was not found`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    } else {
      try {
        const parsed = JSON.parse(rawV2);
        if (Array.isArray(parsed)) {
          for (const t of parsed) {
            triggers.push(t as TriggerIR);
          }
        } else {
          diagnostics.push({
            code: 'SRC-002',
            severity: 'error',
            message: `triggers.v2 file "${manifest.triggers.v2.file}" must be a JSON array`,
            file: manifest.triggers.v2.file,
            line: 1,
            nonSuppressible: true,
          });
        }
      } catch (err) {
        diagnostics.push({
          code: 'SRC-002',
          severity: 'error',
          message: `Invalid JSON in triggers.v2 file "${manifest.triggers.v2.file}": ${err instanceof Error ? err.message : String(err)}`,
          file: manifest.triggers.v2.file,
          line: 1,
          nonSuppressible: true,
        });
      }
    }
  }

  // 7. Assets (icon + additional binary assets)
  const assets: AssetIR[] = [];
  const iconFile = manifest.assets?.icon ?? manifest.module?.icon;
  if (iconFile) {
    const iconBytes = readSnapshotBinary(snapshot, iconFile);
    if (!iconBytes) {
      if (!reportedMissingSpecs.has('assets.icon')) {
        const iconPath = manifest.assets?.icon ? ['assets', 'icon'] : ['module', 'icon'];
        const sp = manifestLineIndex.getSpan(iconPath);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `Configured icon asset "${iconFile}" was not found`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    } else {
      assets.push({
        kind: 'icon',
        name: 'main',
        ext: extOf(iconFile),
        relPath: normalizeRelPath(iconFile),
        bytes: iconBytes,
      });
    }
  }

  if (manifest.assets?.files) {
    const assetPaths = resolveBinaryFilesForSpec(
      snapshot,
      'assets.files',
      manifest.assets.files,
      manifest.assets.sort ?? 'path',
    );
    if (assetPaths.length === 0) {
      if (!reportedMissingSpecs.has('assets.files')) {
        const sp = manifestLineIndex.getSpan(['assets', 'files']);
        diagnostics.push({
          code: 'SRC-001',
          severity: 'error',
          message: `assets.files matched no readable files`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    } else {
      const iconRelNorm = iconFile ? normalizeRelPath(iconFile) : null;
      const nameMode = manifest.assets.nameMode ?? 'stem';
      for (const rel of assetPaths) {
        const normRel = normalizeRelPath(rel);
        if (iconRelNorm && normRel === iconRelNorm) continue;
        const bytes = readSnapshotBinary(snapshot, normRel);
        if (!bytes) continue;
        assets.push({
          kind: 'asset',
          name: nameMode === 'filename' ? basenameOf(normRel) : stemOf(normRel),
          ext: extOf(normRel),
          relPath: normRel,
          bytes,
        });
      }
    }
  }

  // 8. Module IR (when kind === 'module')
  let moduleIR: ModuleIR | undefined;
  if (manifest.kind === 'module' && manifest.module) {
    const modDescRes = resolveTextSource(
      manifest.module.description,
      snapshot,
      diagnostics,
      manifestLineIndex.getSpan(['module', 'description']),
      'module.description',
    );
    const modBgRes = resolveTextSource(
      manifest.module.backgroundEmbedding,
      snapshot,
      diagnostics,
      manifestLineIndex.getSpan(['module', 'backgroundEmbedding']),
      'module.backgroundEmbedding',
    );
    const combinedBg = [backgroundHTML, modBgRes.text].filter((s) => s.length > 0).join('\n');
    moduleIR = {
      name: manifest.module.name,
      description: modDescRes.text,
      namespace: manifest.module.namespace ?? '',
      lowLevelAccess: manifest.module.lowLevelAccess ?? false,
      hideIcon: manifest.module.hideIcon ?? false,
      backgroundEmbedding: combinedBg,
      customModuleToggle: togglesRaw,
    };
  }

  const card: CardIR = {
    name: manifest.card.name,
    nickname: manifest.card.nickname ?? '',
    version: manifest.card.version ?? '',
    creator: manifest.card.creator ?? '',
    tags: manifest.card.tags ?? [],
    description: descRes.text,
    ...(descRes.file
      ? {
          descriptionSpan: {
            file: descRes.file,
            startLine: 1,
            endLine: Math.max(1, descRes.text.split(/\r?\n/).length),
          },
        }
      : {}),
    firstMes: greetings[0] ?? '',
    alternateGreetings: greetings.slice(1),
    greetingSpans,
    creatorNotes: moduleIR ? moduleIR.description : notesRes.text,
    togglesRaw,
    togglesFile,
    togglesStartLine,
    backgroundHTML: moduleIR ? moduleIR.backgroundEmbedding : backgroundHTML,
    defaultVariablesRaw: defVarsRes.text,
    defaultVariablesFile: defVarsRes.file,
    systemPrompt: sysPromptRes.text,
    postHistoryInstructions: phiRes.text,
    personality: persRes.text,
    scenario: scenRes.text,
    exampleMessages: mesExRes.text,
    groupOnlyGreetings: manifest.card.groupOnlyGreetings ?? [],
    source: manifest.card.source ?? [],
    additionalText: addTextRes.text,
    virtualscript: virtScriptRes.text,
    lorePlus: manifest.card.lorePlus ?? false,
  };

  return {
    manifest,
    card,
    ...(moduleIR ? { module: moduleIR } : {}),
    toggles: parsedToggles.toggles,
    lorebook: {
      ...(manifest.lorebookSettings ? { settings: manifest.lorebookSettings } : {}),
      folders,
      entries,
    },
    regex: regexScripts,
    triggers,
    assets,
    passthrough: manifest.passthrough ?? {},
    diagnostics,
  };
}
