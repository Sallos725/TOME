import { emitCharxBytes, emitLegacyRisumBytes } from './charx.js';
import type {
  ArtifactFile,
  BotIR,
  CompileOptions,
  EntryIR,
  FolderIR,
  RegexScriptIR,
  TriggerIR,
} from './types.js';
import { compareCodePoint } from './utils.js';

export function sortKeysRecursive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysRecursive);
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort(compareCodePoint)) {
      sorted[key] = sortKeysRecursive(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function serializeDeterministicJson(value: unknown): string {
  // UTF-8, 2-space indent, LF line endings, literal non-ASCII, no trailing newline (§5.4)
  return JSON.stringify(value, null, 2);
}

function buildCustomScriptObject(sc: RegexScriptIR): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    comment: sc.comment,
    in: sc.in,
    out: sc.out,
    type: sc.type,
  };
  if (sc.flag !== undefined) obj.flag = sc.flag;
  if (sc.ableFlag !== undefined) obj.ableFlag = sc.ableFlag;
  return obj;
}

function buildTriggerObject(tr: TriggerIR): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    comment: tr.comment,
    type: tr.type,
    conditions: tr.conditions,
    effect: tr.effect,
  };
  if (tr.lowLevelAccess !== undefined) obj.lowLevelAccess = tr.lowLevelAccess;
  return obj;
}

function buildRisuFolderEntry(folder: FolderIR): Record<string, unknown> {
  return {
    key: folder.refString,
    comment: folder.name,
    content: '',
    mode: 'folder',
    insertorder: 100,
    alwaysActive: false,
    secondkey: '',
    selective: false,
    bookVersion: 2,
  };
}

function buildRisuNormalEntry(
  entry: EntryIR,
  folderRef: string | null,
): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    key: entry.keys.join(','),
    secondkey: entry.secondaryKeys.join(','),
    insertorder: entry.order,
    comment: entry.title,
    content: entry.emitted,
    mode: 'normal',
    alwaysActive: entry.alwaysActive,
    selective: entry.selective,
    extentions: { risu_case_sensitive: entry.caseSensitive },
    loreCache: null,
    useRegex: entry.useRegex,
    bookVersion: 2,
  };
  if (folderRef !== null) {
    obj.folder = folderRef;
  }
  return obj;
}

function buildV3FolderEntry(folder: FolderIR): Record<string, unknown> {
  return {
    keys: [folder.refString],
    content: '',
    extensions: { risu_case_sensitive: false, risu_loreCache: null },
    enabled: true,
    insertion_order: 100,
    constant: false,
    selective: false,
    name: folder.name,
    comment: folder.name,
    case_sensitive: false,
    use_regex: false,
    mode: 'folder',
  };
}

function buildV3NormalEntry(
  entry: EntryIR,
  folderRef: string | null,
): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    keys: [...entry.keys],
  };
  if (entry.secondaryKeys.length > 0) {
    obj.secondary_keys = [...entry.secondaryKeys];
  }
  obj.content = entry.emitted;
  obj.extensions = {
    risu_case_sensitive: entry.caseSensitive,
    risu_loreCache: null,
  };
  obj.enabled = true;
  obj.insertion_order = entry.order;
  obj.constant = entry.alwaysActive;
  obj.selective = entry.selective;
  obj.name = entry.title;
  obj.comment = entry.title;
  obj.case_sensitive = entry.caseSensitive;
  obj.use_regex = entry.useRegex;
  obj.mode = 'normal';
  if (folderRef !== null) {
    obj.folder = folderRef;
  }
  return obj;
}

function collectLorebookOutputs(ir: BotIR): {
  risuLore: Record<string, unknown>[];
  v3Entries: Record<string, unknown>[];
} {
  const risuLore: Record<string, unknown>[] = [];
  const v3Entries: Record<string, unknown>[] = [];

  for (const folder of ir.lorebook.folders) {
    risuLore.push(buildRisuFolderEntry(folder));
    v3Entries.push(buildV3FolderEntry(folder));
    for (const entry of ir.lorebook.entries) {
      if (entry.folderId === folder.id) {
        risuLore.push(buildRisuNormalEntry(entry, folder.refString));
        v3Entries.push(buildV3NormalEntry(entry, folder.refString));
      }
    }
  }

  for (const entry of ir.lorebook.entries) {
    if (entry.folderId === null) {
      risuLore.push(buildRisuNormalEntry(entry, null));
      v3Entries.push(buildV3NormalEntry(entry, null));
    }
  }

  return { risuLore, v3Entries };
}

export function buildRisuLorebookEntries(ir: BotIR): Record<string, unknown>[] {
  return collectLorebookOutputs(ir).risuLore;
}

export function emitRisuLorebookObject(ir: BotIR): Record<string, unknown> {
  const { risuLore } = collectLorebookOutputs(ir);
  return {
    type: 'risu',
    ver: 1,
    data: risuLore,
  };
}

export function emitRegexExportObject(ir: BotIR): Record<string, unknown> {
  return {
    type: 'regex',
    data: ir.regex.map(buildCustomScriptObject),
  };
}

export function emitV3CardObject(ir: BotIR, timestamp: number): Record<string, unknown> {
  const { v3Entries } = collectLorebookOutputs(ir);
  const customScripts = ir.regex.map(buildCustomScriptObject);
  const triggerscript = ir.triggers.map(buildTriggerObject);

  const bookExtensions: Record<string, unknown> = {};
  if (ir.lorebook.settings?.fullWordMatching !== undefined) {
    bookExtensions.risu_fullWordMatching = ir.lorebook.settings.fullWordMatching;
  }

  const risuaiExt: Record<string, unknown> = {
    defaultVariables: ir.card.defaultVariablesRaw,
    toggles: ir.card.togglesRaw,
    backgroundHTML: ir.card.backgroundHTML,
    customScripts,
    triggerscript,
    additionalText: ir.card.additionalText,
    virtualscript: ir.card.virtualscript,
    lorePlus: ir.card.lorePlus,
  };

  if (ir.lorebook.settings) {
    const ls: Record<string, unknown> = {};
    if (ir.lorebook.settings.tokenBudget !== undefined) {
      ls.tokenBudget = ir.lorebook.settings.tokenBudget;
    }
    if (ir.lorebook.settings.scanDepth !== undefined) {
      ls.scanDepth = ir.lorebook.settings.scanDepth;
    }
    if (ir.lorebook.settings.recursiveScanning !== undefined) {
      ls.recursiveScanning = ir.lorebook.settings.recursiveScanning;
    }
    if (ir.lorebook.settings.fullWordMatching !== undefined) {
      ls.fullWordMatching = ir.lorebook.settings.fullWordMatching;
    }
    risuaiExt.loreSettings = ls;
  }

  if (ir.passthrough.risuai) {
    const sorted = sortKeysRecursive(ir.passthrough.risuai) as Record<string, unknown>;
    for (const [k, v] of Object.entries(sorted)) {
      risuaiExt[k] = v;
    }
  }

  const dataExtensions: Record<string, unknown> = {
    risuai: risuaiExt,
  };
  if (ir.passthrough.extensions) {
    const sorted = sortKeysRecursive(ir.passthrough.extensions) as Record<string, unknown>;
    for (const [k, v] of Object.entries(sorted)) {
      dataExtensions[k] = v;
    }
  }

  return {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: ir.card.name,
      description: ir.card.description,
      personality: ir.card.personality,
      scenario: ir.card.scenario,
      first_mes: ir.card.firstMes,
      mes_example: ir.card.exampleMessages,
      creator_notes: ir.card.creatorNotes,
      system_prompt: ir.card.systemPrompt,
      post_history_instructions: ir.card.postHistoryInstructions,
      alternate_greetings: [...ir.card.alternateGreetings],
      character_book: {
        extensions: bookExtensions,
        entries: v3Entries,
      },
      tags: [...ir.card.tags],
      creator: ir.card.creator,
      character_version: ir.card.version,
      group_only_greetings: [...ir.card.groupOnlyGreetings],
      nickname: ir.card.nickname,
      source: [...ir.card.source],
      creation_date: timestamp,
      modification_date: timestamp,
      extensions: dataExtensions,
    },
  };
}

export function getOutputFilenames(
  ir: BotIR,
  options: Pick<CompileOptions, 'includeCharx' | 'includeModuleCharx' | 'includeRisum'> = {},
): {
  card: string;
  lorebook: string;
  regex: string;
  charx?: string;
  moduleCharx?: string;
  risum?: string;
} {
  const outputs = ir.manifest.outputs;
  const id = ir.manifest.id;
  const charx =
    typeof outputs?.charx === 'string'
      ? outputs.charx
      : outputs?.charx === true || options.includeCharx
        ? `${id}.charx`
        : undefined;
  const moduleCharx =
    typeof outputs?.moduleCharx === 'string'
      ? outputs.moduleCharx
      : outputs?.moduleCharx === true ||
          options.includeModuleCharx ||
          (ir.manifest.kind === 'module' && outputs?.moduleCharx !== false)
        ? `${id}.module.charx`
        : undefined;
  const risum =
    typeof outputs?.risum === 'string'
      ? outputs.risum
      : outputs?.risum === true || options.includeRisum
        ? `${id}.risum`
        : undefined;

  return {
    card: outputs?.card ?? `${id}.json`,
    lorebook: outputs?.lorebook ?? 'lorebook_export.json',
    regex: outputs?.regex ?? 'regex_export.json',
    ...(charx ? { charx } : {}),
    ...(moduleCharx ? { moduleCharx } : {}),
    ...(risum ? { risum } : {}),
  };
}

export function emitM1Artifacts(ir: BotIR, timestamp: number): ArtifactFile[] {
  const names = getOutputFilenames(ir);
  return [
    {
      kind: 'card',
      filename: names.card,
      content: serializeDeterministicJson(emitV3CardObject(ir, timestamp)),
    },
    {
      kind: 'lorebook',
      filename: names.lorebook,
      content: serializeDeterministicJson(emitRisuLorebookObject(ir)),
    },
    {
      kind: 'regex',
      filename: names.regex,
      content: serializeDeterministicJson(emitRegexExportObject(ir)),
    },
  ];
}

export function emitProjectArtifacts(
  ir: BotIR,
  timestamp: number,
  options: Pick<CompileOptions, 'includeCharx' | 'includeModuleCharx' | 'includeRisum'> = {},
): ArtifactFile[] {
  const names = getOutputFilenames(ir, options);
  const artifacts: ArtifactFile[] = [];

  if (ir.manifest.kind === 'card') {
    artifacts.push(...emitM1Artifacts(ir, timestamp));
  } else {
    // kind: 'module' emits .module.charx as primary artifact, plus optional explicit JSON exports
    if (ir.manifest.outputs?.lorebook) {
      artifacts.push({
        kind: 'lorebook',
        filename: names.lorebook,
        content: serializeDeterministicJson(emitRisuLorebookObject(ir)),
      });
    }
    if (ir.manifest.outputs?.regex) {
      artifacts.push({
        kind: 'regex',
        filename: names.regex,
        content: serializeDeterministicJson(emitRegexExportObject(ir)),
      });
    }
  }

  if (names.charx) {
    artifacts.push({
      kind: 'charx',
      filename: names.charx,
      content: emitCharxBytes(ir, timestamp, { asModule: false }),
      binary: true,
    });
  }

  if (names.moduleCharx) {
    artifacts.push({
      kind: 'module-charx',
      filename: names.moduleCharx,
      content: emitCharxBytes(ir, timestamp, { asModule: true }),
      binary: true,
    });
  }

  if (names.risum) {
    artifacts.push({
      kind: 'risum',
      filename: names.risum,
      content: emitLegacyRisumBytes(ir),
      binary: true,
    });
  }

  return artifacts;
}
