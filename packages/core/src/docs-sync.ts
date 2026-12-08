import { defaultApproximateTokenizer } from './tokenizer.js';
import type { BotIR, Tokenizer } from './types.js';

export interface RosterMatrixRow {
  uid: string;
  id: string;
  title: string;
  folderId: string | null;
  folderName: string;
  originFile: string;
  order: number;
  alwaysActive: boolean;
  keysCount: number;
  toggle: string | null;
  toggleDeclared: boolean;
  estimatedTokens: number;
  worldMentions: Array<{ file: string; count: number }>;
  assetRefs: string[];
  missingAssets: string[];
  linksCount: number;
  health: 'ok' | 'warn';
  warnings: string[];
}

export interface DocsSyncReport {
  tokenizerName: string;
  approximateTokens: boolean;
  worldDocCount: number;
  totalEntries: number;
  totalTokens: number;
  rows: RosterMatrixRow[];
  unusedToggles: string[];
  unusedAssets: string[];
  unmentionedInWorldCount: number;
}

const ASSET_CBS_RE =
  /\{\{(?:raw|path|img|image|video|audio|bgm|bg|emotion|asset|video-img|source)::([^}]+?)\}\}/gi;
const TOGGLE_CBS_RE = /\{\{getglobalvar::toggle_([a-zA-Z0-9_-]+)\}\}/gi;

function extractAssetRefs(text: string): string[] {
  const refs = new Set<string>();
  ASSET_CBS_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ASSET_CBS_RE.exec(text)) !== null) {
    const name = m[1]!.trim();
    if (name && !name.includes('{{')) refs.add(name);
  }
  return [...refs];
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle || needle.length < 2) return 0;
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count++;
    pos += needle.length;
  }
  return count;
}

/**
 * Pure Docs Sync & Roster Matrix analyzer (ADR-0001, ADR-0013).
 * Audits cross-references between `world/*.md` SSOT documents, lorebook entries,
 * declared toggles, and bundled assets without touching the filesystem.
 */
export function analyzeDocsSync(
  ir: BotIR,
  worldDocs: Record<string, string>,
  tokenizer: Tokenizer = defaultApproximateTokenizer,
): DocsSyncReport {
  const folderNameById = new Map<string, string>();
  for (const f of ir.lorebook.folders) {
    folderNameById.set(f.id, f.name);
  }

  const declaredToggles = new Set<string>();
  for (const td of ir.toggles) {
    if (
      td.key &&
      td.type !== 'group' &&
      td.type !== 'groupEnd' &&
      td.type !== 'divider' &&
      td.type !== 'caption'
    ) {
      declaredToggles.add(td.key);
    }
  }

  const assetNamesLower = new Set<string>();
  const allAssetNames: string[] = [];
  for (const a of ir.assets) {
    if (a.kind === 'asset') {
      assetNamesLower.add(a.name.toLowerCase());
      assetNamesLower.add(`${a.name}.${a.ext}`.toLowerCase());
      allAssetNames.push(a.name);
    }
  }

  const referencedToggles = new Set<string>();
  const referencedAssetsLower = new Set<string>();

  const scanTextForGlobalRefs = (text: string) => {
    TOGGLE_CBS_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TOGGLE_CBS_RE.exec(text)) !== null) {
      referencedToggles.add(m[1]!);
    }
    for (const ref of extractAssetRefs(text)) {
      referencedAssetsLower.add(ref.toLowerCase());
    }
  };

  scanTextForGlobalRefs(ir.card.description);
  scanTextForGlobalRefs(ir.card.firstMes);
  for (const g of ir.card.alternateGreetings) scanTextForGlobalRefs(g);
  scanTextForGlobalRefs(ir.card.backgroundHTML);
  for (const sc of ir.regex) {
    scanTextForGlobalRefs(sc.in);
    scanTextForGlobalRefs(sc.out);
  }

  const worldEntries = Object.entries(worldDocs);
  const rows: RosterMatrixRow[] = [];
  let totalTokens = 0;
  let unmentionedInWorldCount = 0;

  for (const entry of ir.lorebook.entries) {
    const tokens = tokenizer.countTokens(entry.emitted);
    totalTokens += tokens;

    scanTextForGlobalRefs(entry.emitted);
    if (entry.toggle) referencedToggles.add(entry.toggle);

    const toggleDeclared = !entry.toggle || declaredToggles.has(entry.toggle);
    const assetRefs = extractAssetRefs(entry.emitted);
    const missingAssets =
      ir.assets.length > 0
        ? assetRefs.filter((ref) => !assetNamesLower.has(ref.toLowerCase()))
        : [];

    // Match entry title / primary keys against world/*.md docs
    const searchTerms = Array.from(
      new Set([entry.title.trim(), ...entry.keys.map((k) => k.trim())].filter((s) => s.length >= 2)),
    );
    const worldMentions: Array<{ file: string; count: number }> = [];
    for (const [docPath, docContent] of worldEntries) {
      let docCount = 0;
      for (const term of searchTerms) {
        docCount += countOccurrences(docContent, term);
      }
      if (docCount > 0) {
        worldMentions.push({ file: docPath, count: docCount });
      }
    }

    const warnings: string[] = [];
    if (!entry.alwaysActive && entry.keys.length === 0) {
      warnings.push('키워드 없음');
    }
    if (!toggleDeclared) {
      warnings.push(`미선언 토글: ${entry.toggle}`);
    }
    if (missingAssets.length > 0) {
      warnings.push(`누락 에셋: ${missingAssets.join(', ')}`);
    }
    if (worldEntries.length > 0 && worldMentions.length === 0) {
      unmentionedInWorldCount++;
    }

    rows.push({
      uid: entry.uid,
      id: entry.id,
      title: entry.title,
      folderId: entry.folderId,
      folderName: entry.folderId ? (folderNameById.get(entry.folderId) ?? entry.folderId) : '(Ungrouped)',
      originFile: entry.origin.file,
      order: entry.order,
      alwaysActive: entry.alwaysActive,
      keysCount: entry.keys.length,
      toggle: entry.toggle ?? null,
      toggleDeclared,
      estimatedTokens: tokens,
      worldMentions,
      assetRefs,
      missingAssets,
      linksCount: entry.links.length,
      health: warnings.length > 0 ? 'warn' : 'ok',
      warnings,
    });
  }

  const unusedToggles = [...declaredToggles].filter((k) => !referencedToggles.has(k)).sort();
  const unusedAssets = allAssetNames.filter(
    (name) => !referencedAssetsLower.has(name.toLowerCase()),
  );

  return {
    tokenizerName: tokenizer.name,
    approximateTokens: tokenizer.approximate,
    worldDocCount: worldEntries.length,
    totalEntries: rows.length,
    totalTokens,
    rows,
    unusedToggles,
    unusedAssets,
    unmentionedInWorldCount,
  };
}
