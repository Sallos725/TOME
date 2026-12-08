import { z } from 'zod';
import type {
  InternalDiagnostic,
  Manifest,
  RegexSpec,
  SnapshotInputSpec,
  SourceSpan,
  TextSourceSpec,
  ToggleType,
} from './types.js';
import { isSingleFilenameComponent } from './utils.js';
import { parseYamlWithSpans, type YamlLineIndex } from './yaml-ast.js';

const regexSpecSchema = z.union([
  z.string(),
  z
    .object({
      pattern: z.string(),
      flags: z.string().optional(),
    })
    .strict(),
]);

const stringOrStringArray = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

const textSourceSchema = z.union([
  z.string(),
  z
    .object({
      file: z.string().min(1),
      trim: z.boolean().optional(),
    })
    .strict(),
]);

const greetingsSchema = z
  .object({
    files: stringOrStringArray,
    sort: z.enum(['path', 'name']).optional(),
    stripPattern: regexSpecSchema.optional(),
    trim: z.boolean().optional(),
  })
  .strict();

const togglesSpecSchema = z.union([
  z.string(),
  z
    .object({
      file: z.string().min(1),
      fence: z.string().min(1).optional(),
    })
    .strict(),
]);

const styleSpecSchema = z
  .object({
    files: stringOrStringArray,
    minify: z.enum(['none', 'afterglow-compat']).optional(),
  })
  .strict();

const cardSchema = z
  .object({
    name: z.string().min(1, 'card.name must be a non-empty string'),
    nickname: z.string().optional(),
    version: z.string().optional(),
    creator: z.string().optional(),
    tags: z.array(z.string()).optional(),
    description: textSourceSchema.optional(),
    greetings: greetingsSchema.optional(),
    creatorNotes: textSourceSchema.optional(),
    toggles: togglesSpecSchema.optional(),
    style: styleSpecSchema.optional(),
    defaultVariables: textSourceSchema.optional(),
    systemPrompt: textSourceSchema.optional(),
    postHistoryInstructions: textSourceSchema.optional(),
    personality: textSourceSchema.optional(),
    scenario: textSourceSchema.optional(),
    exampleMessages: textSourceSchema.optional(),
    groupOnlyGreetings: z.array(z.string()).optional(),
    source: z.array(z.string()).optional(),
    additionalText: textSourceSchema.optional(),
    virtualscript: textSourceSchema.optional(),
    lorePlus: z.boolean().optional(),
  })
  .strict();

const entryFieldsSchema = z.record(z.string(), z.unknown());

const folderSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    key: z.string().min(1).optional(),
    slots: z.array(z.string()).optional(),
    defaults: entryFieldsSchema.optional(),
    toggleWrap: z
      .object({
        outer: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const titleTransformSchema = z
  .object({
    strip: z.boolean().optional(),
    stripPattern: regexSpecSchema.optional(),
    prefix: z.string().optional(),
    suffix: z.string().optional(),
    set: z.string().optional(),
  })
  .strict();

const ruleWhenSchema = z
  .object({
    title: regexSpecSchema.optional(),
    path: stringOrStringArray.optional(),
    meta: z.record(z.string(), regexSpecSchema).optional(),
  })
  .strict();

const sourceRuleSchema = z
  .object({
    when: ruleWhenSchema.optional(),
    folder: z.string().min(1).optional(),
    title: titleTransformSchema.optional(),
    id: z
      .object({
        fromTitle: regexSpecSchema.optional(),
      })
      .strict()
      .optional(),
    defaults: entryFieldsSchema.optional(),
    force: entryFieldsSchema.optional(),
    toggleWrap: z
      .object({
        outer: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const sourceSchema = z
  .object({
    id: z.string().min(1),
    files: stringOrStringArray,
    sort: z.enum(['path', 'name']).optional(),
    format: z.enum(['frontmatter', 'heading-blocks', 'whole-file']),
    stripPattern: regexSpecSchema.optional(),
    ignoreHeadings: z.array(regexSpecSchema).optional(),
    metaAliases: z.record(z.string(), z.string()).optional(),
    folder: z.string().min(1).optional(),
    defaults: entryFieldsSchema.optional(),
    force: entryFieldsSchema.optional(),
    toggleWrap: z
      .object({
        outer: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    rules: z.array(sourceRuleSchema).optional(),
    unmatched: z.enum(['error', 'warn', 'skip']).optional(),
  })
  .strict();

const scriptsSchema = z
  .object({
    files: stringOrStringArray,
    sort: z.enum(['path', 'name']).optional(),
  })
  .strict();

const triggersSchema = z
  .object({
    lua: z
      .object({
        files: stringOrStringArray,
        join: z.string().optional(),
        sort: z.enum(['path', 'name']).optional(),
      })
      .strict()
      .optional(),
    v2: z
      .object({
        file: z.string().min(1),
      })
      .strict()
      .optional(),
  })
  .strict();

const lorebookSettingsSchema = z
  .object({
    tokenBudget: z.number().int().nullable().optional(),
    scanDepth: z.number().int().nullable().optional(),
    recursiveScanning: z.boolean().nullable().optional(),
    fullWordMatching: z.boolean().optional(),
  })
  .strict();

const passthroughSchema = z
  .object({
    risuai: z.record(z.string(), z.unknown()).optional(),
    extensions: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const toggleTypeSchema: z.ZodType<ToggleType> = z.enum([
  'check',
  'select',
  'text',
  'textarea',
  'group',
  'groupEnd',
  'divider',
  'caption',
]);

const ssotToggleSelectorSchema = z
  .object({
    group: z.string().optional(),
    pattern: regexSpecSchema.optional(),
    list: z.array(z.string()).optional(),
    types: z.array(toggleTypeSchema).optional(),
  })
  .strict();

const ssotMustEqualTargetSchema = z.union([
  z.object({ toggles: ssotToggleSelectorSchema }).strict(),
  z.object({ file: z.string().min(1), pattern: regexSpecSchema }).strict(),
]);

const ssotRegistrySchema = z
  .object({
    id: z.string().min(1),
    members: z
      .object({
        sources: z.array(z.string().min(1)).optional(),
        folders: z.array(z.string().min(1)).optional(),
        key: z.string().min(1),
      })
      .strict(),
    mustEqual: z.array(ssotMustEqualTargetSchema),
  })
  .strict();

const requiredSectionItemSchema = z.union([
  z.string().min(1),
  z.object({ anyOf: z.array(z.string().min(1)).min(1) }).strict(),
]);

const ssotRequiredSectionsSchema = z
  .object({
    appliesTo: z
      .object({
        sources: z.array(z.string().min(1)).optional(),
        folders: z.array(z.string().min(1)).optional(),
      })
      .strict(),
    heading: regexSpecSchema,
    sections: z.array(requiredSectionItemSchema),
  })
  .strict();

const ssotSchema = z
  .object({
    registries: z.array(ssotRegistrySchema).optional(),
    requiredSections: z
      .union([ssotRequiredSectionsSchema, z.array(ssotRequiredSectionsSchema)])
      .optional(),
  })
  .strict();

const lintSchema = z
  .object({
    rules: z.record(z.string(), z.enum(['off', 'info', 'warn', 'error'])).optional(),
  })
  .strict();

const buildSchema = z
  .object({
    timestamp: z.string().optional(),
  })
  .strict();

const budgetScenarioSchema = z
  .object({
    name: z.string().min(1),
    toggles: z.record(z.string(), z.string()).optional(),
    variables: z.record(z.string(), z.string()).optional(),
    maxTokens: z.number().int().nonnegative().optional(),
  })
  .strict();

const budgetSchema = z
  .object({
    maxTokens: z.number().int().nonnegative().optional(),
    scenarios: z.array(budgetScenarioSchema).optional(),
  })
  .strict();

const moduleSchema = z
  .object({
    name: z.string().min(1, 'module.name must be a non-empty string'),
    description: textSourceSchema.optional(),
    namespace: z.string().optional(),
    icon: z.string().min(1).optional(),
    lowLevelAccess: z.boolean().optional(),
    hideIcon: z.boolean().optional(),
    toggles: togglesSpecSchema.optional(),
    style: styleSpecSchema.optional(),
    backgroundEmbedding: textSourceSchema.optional(),
  })
  .strict();

const assetsSchema = z
  .object({
    icon: z.string().min(1).optional(),
    files: stringOrStringArray.optional(),
    sort: z.enum(['path', 'name']).optional(),
    nameMode: z.enum(['stem', 'filename']).optional(),
  })
  .strict();

const outputsSchema = z
  .object({
    card: z.string().min(1).optional(),
    lorebook: z.string().min(1).optional(),
    regex: z.string().min(1).optional(),
    charx: z.union([z.string().min(1), z.boolean()]).optional(),
    moduleCharx: z.union([z.string().min(1), z.boolean()]).optional(),
    risum: z.union([z.string().min(1), z.boolean()]).optional(),
  })
  .strict();

const manifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.enum(['card', 'module']),
    id: z
      .string()
      .min(1)
      .refine(isSingleFilenameComponent, 'id must be a valid single filename component'),
    card: cardSchema.optional(),
    module: moduleSchema.optional(),
    assets: assetsSchema.optional(),
    folders: z.array(folderSchema).optional(),
    sources: z.array(sourceSchema).optional(),
    transforms: z
      .object({
        toggleWrap: z
          .object({
            test: z.string().min(1).optional(),
            outer: z.array(z.string().min(1)).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    scripts: z.array(scriptsSchema).optional(),
    triggers: triggersSchema.optional(),
    lorebookSettings: lorebookSettingsSchema.optional(),
    passthrough: passthroughSchema.optional(),
    ssot: ssotSchema.optional(),
    lint: lintSchema.optional(),
    build: buildSchema.optional(),
    budget: budgetSchema.optional(),
    outputs: outputsSchema.optional(),
  })
  .strict();

export function compileRegexSpec(
  spec: RegexSpec,
  defaultFlags = '',
): { regex: RegExp | null; error?: string } {
  const pattern = typeof spec === 'string' ? spec : spec.pattern;
  const flags = typeof spec === 'string' ? defaultFlags : (spec.flags ?? defaultFlags);
  if (/^\(\?[imsux-]+\)/.test(pattern)) {
    return {
      regex: null,
      error: `Inline regex flags (e.g. (?m)) are not supported in JS RegExp; use { pattern, flags } instead`,
    };
  }
  try {
    return { regex: new RegExp(pattern, flags) };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export type TimestampPolicy =
  | { kind: 'git' }
  | { kind: 'epoch' }
  | { kind: 'now' }
  | { kind: 'fixed'; unix: number };

export function parseTimestampPolicy(
  raw: string | undefined,
): { policy: TimestampPolicy | null; error?: string } {
  if (raw === undefined || raw === 'git') {
    return { policy: { kind: 'git' } };
  }
  if (raw === 'epoch') {
    return { policy: { kind: 'epoch' } };
  }
  if (raw === 'now') {
    return { policy: { kind: 'now' } };
  }
  if (raw.startsWith('fixed:')) {
    const numStr = raw.slice('fixed:'.length);
    if (!/^-?\d+$/.test(numStr)) {
      return {
        policy: null,
        error: `Malformed build.timestamp "${raw}": expected fixed:<integer unix timestamp>`,
      };
    }
    const unix = Number(numStr);
    if (!Number.isSafeInteger(unix) || unix < 0) {
      return {
        policy: null,
        error: `Invalid build.timestamp "${raw}": expected non-negative integer unix timestamp`,
      };
    }
    return { policy: { kind: 'fixed', unix } };
  }
  return {
    policy: null,
    error: `Invalid build.timestamp "${raw}": expected "git", "epoch", "now", or "fixed:<unix>"`,
  };
}

export interface ParsedManifestResult {
  manifest: Manifest | null;
  lineIndex: YamlLineIndex;
  diagnostics: InternalDiagnostic[];
  hasBlockingError: boolean;
}

export function parseManifest(raw: string, file = 'bot.yaml'): ParsedManifestResult {
  const { value, lineIndex, errors } = parseYamlWithSpans(raw, file);
  const diagnostics: InternalDiagnostic[] = [];

  for (const err of errors) {
    diagnostics.push({
      code: 'MAN-001',
      severity: 'error',
      message: err.isDuplicateKey
        ? `Duplicate YAML key in ${file}: ${err.message}`
        : `YAML syntax error in ${file}: ${err.message}`,
      file,
      line: err.line,
      column: err.column,
      nonSuppressible: true,
    });
  }

  if (errors.length > 0) {
    return { manifest: null, lineIndex, diagnostics, hasBlockingError: true };
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    diagnostics.push({
      code: 'MAN-001',
      severity: 'error',
      message: `${file} must be a YAML mapping`,
      file,
      line: 1,
      column: 1,
      nonSuppressible: true,
    });
    return { manifest: null, lineIndex, diagnostics, hasBlockingError: true };
  }

  const rawObj = value as Record<string, unknown>;

  // Explicit early rejection of unsupported schemaVersion or kind before deeper checks
  let earlyUnsupported = false;
  if ('schemaVersion' in rawObj && rawObj.schemaVersion !== 1) {
    const span = lineIndex.getSpan(['schemaVersion']);
    diagnostics.push({
      code: 'MAN-001',
      severity: 'error',
      message: `Unsupported schemaVersion "${String(rawObj.schemaVersion)}": M1 supports only schemaVersion: 1`,
      file,
      line: span.startLine,
      column: lineIndex.getColumn(['schemaVersion']),
      nonSuppressible: true,
    });
    earlyUnsupported = true;
  }
  if ('kind' in rawObj && rawObj.kind !== 'card' && rawObj.kind !== 'module') {
    const span = lineIndex.getSpan(['kind']);
    diagnostics.push({
      code: 'MAN-001',
      severity: 'error',
      message: `Unsupported project kind "${String(rawObj.kind)}": expected "card" or "module"`,
      file,
      line: span.startLine,
      column: lineIndex.getColumn(['kind']),
      nonSuppressible: true,
    });
    earlyUnsupported = true;
  }
  if (earlyUnsupported) {
    return { manifest: null, lineIndex, diagnostics, hasBlockingError: true };
  }

  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      if (issue.code === 'unrecognized_keys') {
        for (const k of issue.keys) {
          const fullPath = [...issue.path, k];
          const span = lineIndex.getSpan(fullPath);
          diagnostics.push({
            code: 'MAN-001',
            severity: 'error',
            message: `Unknown manifest key "${k}" at ${fullPath.join('.')}`,
            file,
            line: span.startLine,
            column: lineIndex.getColumn(fullPath),
            nonSuppressible: true,
          });
        }
      } else {
        const span = lineIndex.getSpan(issue.path);
        const pathLabel = issue.path.length > 0 ? issue.path.join('.') : 'root';
        diagnostics.push({
          code: 'MAN-001',
          severity: 'error',
          message: `Invalid manifest value at ${pathLabel}: ${issue.message}`,
          file,
          line: span.startLine,
          column: lineIndex.getColumn(issue.path),
          nonSuppressible: true,
        });
      }
    }
    return { manifest: null, lineIndex, diagnostics, hasBlockingError: true };
  }

  const data = parsed.data;
  if (data.kind === 'card' && !data.card) {
    const span = lineIndex.getSpan(['card']);
    diagnostics.push({
      code: 'MAN-001',
      severity: 'error',
      message: `kind: card requires a "card" section`,
      file,
      line: span.startLine,
      column: lineIndex.getColumn(['card']),
      nonSuppressible: true,
    });
    return { manifest: null, lineIndex, diagnostics, hasBlockingError: true };
  }
  if (data.kind === 'module' && !data.module) {
    const span = lineIndex.getSpan(['module']);
    diagnostics.push({
      code: 'MAN-001',
      severity: 'error',
      message: `kind: module requires a "module" section`,
      file,
      line: span.startLine,
      column: lineIndex.getColumn(['module']),
      nonSuppressible: true,
    });
    return { manifest: null, lineIndex, diagnostics, hasBlockingError: true };
  }

  const normalizedCard = data.card ?? {
    name: data.module!.name,
    creatorNotes: data.module!.description,
    toggles: data.module!.toggles,
    style: data.module!.style,
  };

  const manifest: Manifest = {
    schemaVersion: data.schemaVersion,
    kind: data.kind,
    id: data.id,
    card: normalizedCard,
    module: data.module,
    assets: data.assets,
    folders: data.folders ?? [],
    sources: data.sources ?? [],
    transforms: data.transforms,
    scripts: data.scripts ?? [],
    triggers: data.triggers,
    lorebookSettings: data.lorebookSettings,
    passthrough: data.passthrough,
    ssot: data.ssot,
    lint: data.lint,
    build: data.build,
    budget: data.budget,
    outputs: data.outputs,
  };

  // Validate build.timestamp
  if (manifest.build?.timestamp !== undefined) {
    const ts = parseTimestampPolicy(manifest.build.timestamp);
    if (!ts.policy) {
      const span = lineIndex.getSpan(['build', 'timestamp']);
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: ts.error ?? 'Invalid build.timestamp',
        file,
        line: span.startLine,
        column: lineIndex.getColumn(['build', 'timestamp']),
        nonSuppressible: true,
      });
    }
  }

  // Validate unique folder IDs and unique final folder keys
  const folderIdMap = new Map<string, SourceSpan>();
  const folderKeyMap = new Map<string, SourceSpan>();
  for (let i = 0; i < manifest.folders.length; i++) {
    const f = manifest.folders[i]!;
    const idSpan = lineIndex.getSpan(['folders', i, 'id']);
    if (folderIdMap.has(f.id)) {
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: `Duplicate folder id "${f.id}"`,
        file,
        line: idSpan.startLine,
        column: lineIndex.getColumn(['folders', i, 'id']),
        related: [folderIdMap.get(f.id)!],
        nonSuppressible: true,
      });
    } else {
      folderIdMap.set(f.id, idSpan);
    }

    const finalKey = f.key ?? `${manifest.id}-${f.id}`;
    const keySpan = lineIndex.getSpan(['folders', i, f.key ? 'key' : 'id']);
    if (folderKeyMap.has(finalKey)) {
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: `Duplicate final folder key "${finalKey}"`,
        file,
        line: keySpan.startLine,
        column: lineIndex.getColumn(['folders', i, f.key ? 'key' : 'id']),
        related: [folderKeyMap.get(finalKey)!],
        nonSuppressible: true,
      });
    } else {
      folderKeyMap.set(finalKey, keySpan);
    }
  }

  // Validate unique source IDs, folder references, and regexes
  const sourceIdMap = new Map<string, SourceSpan>();
  const checkRegex = (spec: RegexSpec | undefined, path: (string | number)[]) => {
    if (!spec) return;
    const res = compileRegexSpec(spec);
    if (!res.regex) {
      const span = lineIndex.getSpan(path);
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: `Invalid regex at ${path.join('.')}: ${res.error}`,
        file,
        line: span.startLine,
        column: lineIndex.getColumn(path),
        nonSuppressible: true,
      });
    }
  };

  if (manifest.card.greetings?.stripPattern) {
    checkRegex(manifest.card.greetings.stripPattern, ['card', 'greetings', 'stripPattern']);
  }

  for (let i = 0; i < manifest.sources.length; i++) {
    const src = manifest.sources[i]!;
    const idSpan = lineIndex.getSpan(['sources', i, 'id']);
    if (sourceIdMap.has(src.id)) {
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: `Duplicate source id "${src.id}"`,
        file,
        line: idSpan.startLine,
        column: lineIndex.getColumn(['sources', i, 'id']),
        related: [sourceIdMap.get(src.id)!],
        nonSuppressible: true,
      });
    } else {
      sourceIdMap.set(src.id, idSpan);
    }

    if (src.folder && !folderIdMap.has(src.folder)) {
      const fSpan = lineIndex.getSpan(['sources', i, 'folder']);
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: `Unknown folder "${src.folder}" referenced by source "${src.id}"`,
        file,
        line: fSpan.startLine,
        column: lineIndex.getColumn(['sources', i, 'folder']),
        nonSuppressible: true,
      });
    }

    checkRegex(src.stripPattern, ['sources', i, 'stripPattern']);
    if (src.ignoreHeadings) {
      for (let h = 0; h < src.ignoreHeadings.length; h++) {
        checkRegex(src.ignoreHeadings[h], ['sources', i, 'ignoreHeadings', h]);
      }
    }

    if (src.rules) {
      for (let r = 0; r < src.rules.length; r++) {
        const rule = src.rules[r]!;
        if (rule.folder && !folderIdMap.has(rule.folder)) {
          const rfSpan = lineIndex.getSpan(['sources', i, 'rules', r, 'folder']);
          diagnostics.push({
            code: 'MAN-001',
            severity: 'error',
            message: `Unknown folder "${rule.folder}" referenced by source "${src.id}" rule #${r}`,
            file,
            line: rfSpan.startLine,
            column: lineIndex.getColumn(['sources', i, 'rules', r, 'folder']),
            nonSuppressible: true,
          });
        }
        checkRegex(rule.when?.title, ['sources', i, 'rules', r, 'when', 'title']);
        if (rule.when?.meta) {
          for (const [mk, mv] of Object.entries(rule.when.meta)) {
            checkRegex(mv, ['sources', i, 'rules', r, 'when', 'meta', mk]);
          }
        }
        checkRegex(rule.title?.stripPattern, ['sources', i, 'rules', r, 'title', 'stripPattern']);
        checkRegex(rule.id?.fromTitle, ['sources', i, 'rules', r, 'id', 'fromTitle']);
      }
    }
  }

  // Validate SSOT regexes
  if (manifest.ssot?.registries) {
    for (let i = 0; i < manifest.ssot.registries.length; i++) {
      const reg = manifest.ssot.registries[i]!;
      for (let j = 0; j < reg.mustEqual.length; j++) {
        const t = reg.mustEqual[j]!;
        if ('toggles' in t && t.toggles.pattern) {
          checkRegex(t.toggles.pattern, ['ssot', 'registries', i, 'mustEqual', j, 'toggles', 'pattern']);
        } else if ('file' in t) {
          checkRegex(t.pattern, ['ssot', 'registries', i, 'mustEqual', j, 'pattern']);
        }
      }
    }
  }
  if (manifest.ssot?.requiredSections) {
    const list = Array.isArray(manifest.ssot.requiredSections)
      ? manifest.ssot.requiredSections
      : [manifest.ssot.requiredSections];
    for (let i = 0; i < list.length; i++) {
      const path = Array.isArray(manifest.ssot.requiredSections)
        ? ['ssot', 'requiredSections', i, 'heading']
        : ['ssot', 'requiredSections', 'heading'];
      checkRegex(list[i]!.heading, path);
    }
  }

  // Validate output filenames (single filename components, no duplicates)
  const outputCard = manifest.outputs?.card ?? `${manifest.id}.json`;
  const outputLorebook = manifest.outputs?.lorebook ?? 'lorebook_export.json';
  const outputRegex = manifest.outputs?.regex ?? 'regex_export.json';
  const outputChecks: Array<[string, string, (string | number)[]]> = [
    ['card', outputCard, manifest.outputs?.card ? ['outputs', 'card'] : ['id']],
    ['lorebook', outputLorebook, manifest.outputs?.lorebook ? ['outputs', 'lorebook'] : ['outputs']],
    ['regex', outputRegex, manifest.outputs?.regex ? ['outputs', 'regex'] : ['outputs']],
  ];
  if (typeof manifest.outputs?.charx === 'string') {
    outputChecks.push(['charx', manifest.outputs.charx, ['outputs', 'charx']]);
  }
  if (typeof manifest.outputs?.moduleCharx === 'string') {
    outputChecks.push(['moduleCharx', manifest.outputs.moduleCharx, ['outputs', 'moduleCharx']]);
  } else if (manifest.kind === 'module') {
    outputChecks.push(['moduleCharx', `${manifest.id}.module.charx`, ['id']]);
  }
  if (typeof manifest.outputs?.risum === 'string') {
    outputChecks.push(['risum', manifest.outputs.risum, ['outputs', 'risum']]);
  }
  const seenOutputs = new Map<string, string>();
  for (const [kind, fname, path] of outputChecks) {
    if (!isSingleFilenameComponent(fname)) {
      const span = lineIndex.getSpan(path);
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: `Invalid output filename "${fname}" for ${kind}: must be a single filename without path separators`,
        file,
        line: span.startLine,
        column: lineIndex.getColumn(path),
        nonSuppressible: true,
      });
    } else if (seenOutputs.has(fname)) {
      const span = lineIndex.getSpan(path);
      diagnostics.push({
        code: 'MAN-001',
        severity: 'error',
        message: `Duplicate output filename "${fname}" shared by ${seenOutputs.get(fname)} and ${kind}`,
        file,
        line: span.startLine,
        column: lineIndex.getColumn(path),
        nonSuppressible: true,
      });
    } else {
      seenOutputs.set(fname, kind);
    }
  }

  const hasBlockingError = diagnostics.some((d) => d.severity === 'error');
  return {
    manifest: hasBlockingError ? null : manifest,
    lineIndex,
    diagnostics,
    hasBlockingError,
  };
}

function toArray(v: string | string[]): string[] {
  return Array.isArray(v) ? v : [v];
}

/**
 * Pure helper used by CLI / Studio adapters to know which manifest-relative files and globs
 * need to be enumerated and loaded into WorkspaceSnapshot.
 */
export function extractManifestInputSpecs(
  manifest: Manifest,
  lineIndex: YamlLineIndex,
): SnapshotInputSpec[] {
  const specs: SnapshotInputSpec[] = [];

  const pushTextSource = (
    specId: string,
    val: TextSourceSpec | undefined,
    path: (string | number)[],
  ) => {
    if (val && typeof val === 'object' && 'file' in val) {
      specs.push({
        id: specId,
        kind: 'singleFile',
        patterns: [val.file],
        sort: 'path',
        manifestSpan: lineIndex.getSpan([...path, 'file']),
        fieldPath: [...path, 'file'].join('.'),
      });
    }
  };

  pushTextSource('card.description', manifest.card.description, ['card', 'description']);
  pushTextSource('card.creatorNotes', manifest.card.creatorNotes, ['card', 'creatorNotes']);
  pushTextSource('card.defaultVariables', manifest.card.defaultVariables, ['card', 'defaultVariables']);
  pushTextSource('card.systemPrompt', manifest.card.systemPrompt, ['card', 'systemPrompt']);
  pushTextSource('card.postHistoryInstructions', manifest.card.postHistoryInstructions, [
    'card',
    'postHistoryInstructions',
  ]);
  pushTextSource('card.personality', manifest.card.personality, ['card', 'personality']);
  pushTextSource('card.scenario', manifest.card.scenario, ['card', 'scenario']);
  pushTextSource('card.exampleMessages', manifest.card.exampleMessages, ['card', 'exampleMessages']);
  pushTextSource('card.additionalText', manifest.card.additionalText, ['card', 'additionalText']);
  pushTextSource('card.virtualscript', manifest.card.virtualscript, ['card', 'virtualscript']);

  if (manifest.card.toggles && typeof manifest.card.toggles === 'object') {
    specs.push({
      id: 'card.toggles',
      kind: 'singleFile',
      patterns: [manifest.card.toggles.file],
      sort: 'path',
      manifestSpan: lineIndex.getSpan(['card', 'toggles', 'file']),
      fieldPath: 'card.toggles.file',
    });
  }

  if (manifest.card.greetings) {
    specs.push({
      id: 'card.greetings',
      kind: 'greeting',
      patterns: toArray(manifest.card.greetings.files),
      sort: manifest.card.greetings.sort ?? 'path',
      manifestSpan: lineIndex.getSpan(['card', 'greetings', 'files']),
      fieldPath: 'card.greetings.files',
    });
  }

  if (manifest.card.style) {
    specs.push({
      id: 'card.style',
      kind: 'style',
      patterns: toArray(manifest.card.style.files),
      sort: 'path',
      manifestSpan: lineIndex.getSpan(['card', 'style', 'files']),
      fieldPath: 'card.style.files',
    });
  }

  for (let i = 0; i < manifest.sources.length; i++) {
    const src = manifest.sources[i]!;
    specs.push({
      id: `source:${src.id}`,
      kind: 'source',
      patterns: toArray(src.files),
      sort: src.sort ?? 'path',
      manifestSpan: lineIndex.getSpan(['sources', i, 'files']),
      fieldPath: `sources[${i}].files`,
    });
  }

  for (let i = 0; i < manifest.scripts.length; i++) {
    const sc = manifest.scripts[i]!;
    specs.push({
      id: `scripts:${i}`,
      kind: 'script',
      patterns: toArray(sc.files),
      sort: sc.sort ?? 'path',
      manifestSpan: lineIndex.getSpan(['scripts', i, 'files']),
      fieldPath: `scripts[${i}].files`,
    });
  }

  if (manifest.triggers?.lua) {
    specs.push({
      id: 'triggers.lua',
      kind: 'luaTrigger',
      patterns: toArray(manifest.triggers.lua.files),
      sort: manifest.triggers.lua.sort ?? 'path',
      manifestSpan: lineIndex.getSpan(['triggers', 'lua', 'files']),
      fieldPath: 'triggers.lua.files',
    });
  }

  if (manifest.triggers?.v2) {
    specs.push({
      id: 'triggers.v2',
      kind: 'singleFile',
      patterns: [manifest.triggers.v2.file],
      sort: 'path',
      manifestSpan: lineIndex.getSpan(['triggers', 'v2', 'file']),
      fieldPath: 'triggers.v2.file',
    });
  }

  if (manifest.ssot?.registries) {
    for (let i = 0; i < manifest.ssot.registries.length; i++) {
      const reg = manifest.ssot.registries[i]!;
      for (let j = 0; j < reg.mustEqual.length; j++) {
        const target = reg.mustEqual[j]!;
        if ('file' in target) {
          specs.push({
            id: `ssot.registry:${reg.id}:${j}`,
            kind: 'singleFile',
            patterns: [target.file],
            sort: 'path',
            manifestSpan: lineIndex.getSpan(['ssot', 'registries', i, 'mustEqual', j, 'file']),
            fieldPath: `ssot.registries[${i}].mustEqual[${j}].file`,
          });
        }
      }
    }
  }

  if (manifest.module) {
    pushTextSource('module.description', manifest.module.description, ['module', 'description']);
    pushTextSource('module.backgroundEmbedding', manifest.module.backgroundEmbedding, [
      'module',
      'backgroundEmbedding',
    ]);
    if (manifest.module.toggles && typeof manifest.module.toggles === 'object' && !manifest.card.toggles) {
      specs.push({
        id: 'module.toggles',
        kind: 'singleFile',
        patterns: [manifest.module.toggles.file],
        sort: 'path',
        manifestSpan: lineIndex.getSpan(['module', 'toggles', 'file']),
        fieldPath: 'module.toggles.file',
      });
    }
  }

  const iconFile = manifest.assets?.icon ?? manifest.module?.icon;
  if (iconFile) {
    const iconPath = manifest.assets?.icon ? ['assets', 'icon'] : ['module', 'icon'];
    specs.push({
      id: 'assets.icon',
      kind: 'assetIcon',
      patterns: [iconFile],
      sort: 'path',
      manifestSpan: lineIndex.getSpan(iconPath),
      fieldPath: iconPath.join('.'),
      binary: true,
    });
  }

  if (manifest.assets?.files) {
    specs.push({
      id: 'assets.files',
      kind: 'asset',
      patterns: toArray(manifest.assets.files),
      sort: manifest.assets.sort ?? 'path',
      manifestSpan: lineIndex.getSpan(['assets', 'files']),
      fieldPath: 'assets.files',
      binary: true,
    });
  }

  return specs;
}
