export type SourceSpan = {
  file: string;
  startLine: number;
  endLine: number;
};

export type ProvenanceLayer =
  | 'builtin'
  | 'folderDefaults'
  | 'sourceDefaults'
  | 'ruleDefaults'
  | 'meta'
  | 'sourceForce'
  | 'ruleForce'
  | 'reader'
  | 'transform';

export interface Provenance {
  layer: ProvenanceLayer;
  sourceId?: string;
  ruleIndex?: number;
  span?: SourceSpan;
}

export type DiagnosticSeverity = 'error' | 'warn' | 'info';

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  message: string;
  file: string;
  line: number;
  column?: number;
  entryUid?: string;
  provenance?: Provenance;
  hint?: string;
  related?: SourceSpan[];
}

export interface InternalDiagnostic extends Diagnostic {
  /** True when the error prevents valid resolution or emission and cannot be lowered by lint config. */
  nonSuppressible?: boolean;
}

export type RegexSpec = string | { pattern: string; flags?: string };

export type TextSourceSpec = string | { file: string; trim?: boolean };

export interface GreetingsSpec {
  files: string | string[];
  sort?: 'path' | 'name';
  stripPattern?: RegexSpec;
  trim?: boolean;
}

export interface TogglesSpec {
  file: string;
  fence?: string;
}

export interface StyleSpec {
  files: string | string[];
  minify?: 'none' | 'afterglow-compat';
}

export interface CardManifestSpec {
  name: string;
  nickname?: string;
  version?: string;
  creator?: string;
  tags?: string[];
  description?: TextSourceSpec;
  greetings?: GreetingsSpec;
  creatorNotes?: TextSourceSpec;
  toggles?: string | TogglesSpec;
  style?: StyleSpec;
  defaultVariables?: TextSourceSpec;
  systemPrompt?: TextSourceSpec;
  postHistoryInstructions?: TextSourceSpec;
  personality?: TextSourceSpec;
  scenario?: TextSourceSpec;
  exampleMessages?: TextSourceSpec;
  groupOnlyGreetings?: string[];
  source?: string[];
  additionalText?: TextSourceSpec;
  virtualscript?: TextSourceSpec;
  lorePlus?: boolean;
}

export interface EntryFieldsSpec {
  title?: unknown;
  keys?: unknown;
  secondaryKeys?: unknown;
  selective?: unknown;
  order?: unknown;
  alwaysActive?: unknown;
  useRegex?: unknown;
  caseSensitive?: unknown;
  toggle?: unknown;
  links?: unknown;
  [extra: string]: unknown;
}

export interface ToggleWrapSpec {
  test?: string;
  outer?: string[];
}

export interface FolderManifestSpec {
  id: string;
  name: string;
  key?: string;
  slots?: string[];
  defaults?: EntryFieldsSpec;
  toggleWrap?: { outer?: string[] };
}

export interface TitleTransformSpec {
  strip?: boolean;
  stripPattern?: RegexSpec;
  prefix?: string;
  suffix?: string;
  set?: string;
}

export interface RuleWhenSpec {
  title?: RegexSpec;
  path?: string | string[];
  meta?: Record<string, RegexSpec>;
}

export interface SourceRuleSpec {
  when?: RuleWhenSpec;
  folder?: string;
  title?: TitleTransformSpec;
  id?: { fromTitle?: RegexSpec };
  defaults?: EntryFieldsSpec;
  force?: EntryFieldsSpec;
  toggleWrap?: { outer?: string[] };
}

export interface SourceManifestSpec {
  id: string;
  files: string | string[];
  sort?: 'path' | 'name';
  format: 'frontmatter' | 'heading-blocks' | 'whole-file';
  stripPattern?: RegexSpec;
  ignoreHeadings?: RegexSpec[];
  metaAliases?: Record<string, string>;
  folder?: string;
  defaults?: EntryFieldsSpec;
  force?: EntryFieldsSpec;
  toggleWrap?: { outer?: string[] };
  rules?: SourceRuleSpec[];
  unmatched?: 'error' | 'warn' | 'skip';
}

export interface ScriptsManifestSpec {
  files: string | string[];
  sort?: 'path' | 'name';
}

export interface TriggersManifestSpec {
  lua?: {
    files: string | string[];
    join?: string;
    sort?: 'path' | 'name';
  };
  v2?: {
    file: string;
  };
}

export interface LorebookSettingsSpec {
  tokenBudget?: number | null;
  scanDepth?: number | null;
  recursiveScanning?: boolean | null;
  fullWordMatching?: boolean;
}

export interface PassthroughSpec {
  risuai?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
}

export type ToggleType =
  | 'check'
  | 'select'
  | 'text'
  | 'textarea'
  | 'group'
  | 'groupEnd'
  | 'divider'
  | 'caption';

export interface SsotToggleSelector {
  group?: string;
  pattern?: RegexSpec;
  list?: string[];
  types?: ToggleType[];
}

export type SsotMustEqualTarget =
  | { toggles: SsotToggleSelector }
  | { file: string; pattern: RegexSpec };

export interface SsotRegistrySpec {
  id: string;
  members: {
    sources?: string[];
    folders?: string[];
    key: string;
  };
  mustEqual: SsotMustEqualTarget[];
}

export type RequiredSectionSpec = string | { anyOf: string[] };

export interface SsotRequiredSectionsSpec {
  appliesTo: {
    sources?: string[];
    folders?: string[];
  };
  heading: RegexSpec;
  sections: RequiredSectionSpec[];
}

export interface SsotManifestSpec {
  registries?: SsotRegistrySpec[];
  requiredSections?: SsotRequiredSectionsSpec | SsotRequiredSectionsSpec[];
}

export type LintRuleLevel = 'off' | 'info' | 'warn' | 'error';

export interface LintManifestSpec {
  rules?: Record<string, LintRuleLevel>;
}

export interface BuildManifestSpec {
  timestamp?: string;
}

export interface BudgetScenarioSpec {
  name: string;
  toggles?: Record<string, string>;
  variables?: Record<string, string>;
  maxTokens?: number;
}

export interface BudgetManifestSpec {
  maxTokens?: number;
  scenarios?: BudgetScenarioSpec[];
}

export interface ModuleManifestSpec {
  name: string;
  description?: TextSourceSpec;
  namespace?: string;
  icon?: string;
  lowLevelAccess?: boolean;
  hideIcon?: boolean;
  toggles?: string | TogglesSpec;
  style?: StyleSpec;
  backgroundEmbedding?: TextSourceSpec;
}

export interface AssetsManifestSpec {
  icon?: string;
  files?: string | string[];
  sort?: 'path' | 'name';
  nameMode?: 'stem' | 'filename';
}

export interface OutputsManifestSpec {
  card?: string;
  lorebook?: string;
  regex?: string;
  charx?: string | boolean;
  moduleCharx?: string | boolean;
  risum?: string | boolean;
}

export interface Manifest {
  schemaVersion: 1;
  kind: 'card' | 'module';
  id: string;
  card: CardManifestSpec;
  module?: ModuleManifestSpec;
  assets?: AssetsManifestSpec;
  folders: FolderManifestSpec[];
  sources: SourceManifestSpec[];
  transforms?: {
    toggleWrap?: ToggleWrapSpec;
  };
  scripts: ScriptsManifestSpec[];
  triggers?: TriggersManifestSpec;
  lorebookSettings?: LorebookSettingsSpec;
  passthrough?: PassthroughSpec;
  ssot?: SsotManifestSpec;
  lint?: LintManifestSpec;
  build?: BuildManifestSpec;
  budget?: BudgetManifestSpec;
  outputs?: OutputsManifestSpec;
}

export interface ToggleDef {
  key: string;
  label: string;
  type: ToggleType;
  options?: string[];
  line: number;
  group?: string;
  file?: string;
}

export interface DecoratorIR {
  name: string;
  args: string[];
  fallback: boolean;
  line: number;
}

export interface SourceMapSegment {
  emittedStart: number;
  emittedEnd: number;
  bodyStart: number | null;
  generatedBy?: SourceSpan[];
}

export interface FolderIR {
  id: string;
  name: string;
  key: string;
  refString: string;
  span?: SourceSpan;
}

export interface EntryIR {
  id: string;
  uid: string;
  sourceId?: string;
  title: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  order: number;
  alwaysActive: boolean;
  useRegex: boolean;
  caseSensitive: boolean;
  folderId: string | null;
  toggle?: string;
  links: string[];
  meta: Record<string, unknown>;
  body: string;
  emitted: string;
  sourceMap: SourceMapSegment[];
  decorators: DecoratorIR[];
  origin: SourceSpan;
  bodyLines: number[];
  provenance: Partial<Record<keyof EntryIR, Provenance>>;
  lintIgnore: string[];
  isSlot?: boolean;
}

export interface RegexScriptIR {
  comment: string;
  in: string;
  out: string;
  type: string;
  flag?: string;
  ableFlag?: boolean;
  origin: SourceSpan;
}

export interface TriggerIR {
  comment: string;
  type: string;
  conditions: unknown[];
  effect: unknown[];
  lowLevelAccess?: boolean;
  origin?: SourceSpan;
}

export interface CardIR {
  name: string;
  nickname: string;
  version: string;
  creator: string;
  tags: string[];
  description: string;
  descriptionSpan?: SourceSpan;
  firstMes: string;
  alternateGreetings: string[];
  greetingSpans: SourceSpan[];
  creatorNotes: string;
  togglesRaw: string;
  togglesFile?: string;
  togglesStartLine?: number;
  backgroundHTML: string;
  defaultVariablesRaw: string;
  defaultVariablesFile?: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  personality: string;
  scenario: string;
  exampleMessages: string;
  groupOnlyGreetings: string[];
  source: string[];
  additionalText: string;
  virtualscript: string;
  lorePlus: boolean;
}

export interface AssetIR {
  kind: 'icon' | 'asset';
  name: string;
  ext: string;
  relPath: string;
  bytes: Uint8Array;
}

export interface ModuleIR {
  name: string;
  description: string;
  namespace: string;
  lowLevelAccess: boolean;
  hideIcon: boolean;
  backgroundEmbedding: string;
  customModuleToggle: string;
}

export interface BotIR {
  manifest: Manifest;
  card: CardIR;
  module?: ModuleIR;
  toggles: ToggleDef[];
  lorebook: {
    settings?: LorebookSettingsSpec;
    folders: FolderIR[];
    entries: EntryIR[];
  };
  regex: RegexScriptIR[];
  triggers: TriggerIR[];
  assets: AssetIR[];
  passthrough: PassthroughSpec;
  diagnostics: InternalDiagnostic[];
}

export interface SnapshotInputSpec {
  id: string;
  kind:
    | 'source'
    | 'greeting'
    | 'style'
    | 'script'
    | 'luaTrigger'
    | 'singleFile'
    | 'assetIcon'
    | 'asset';
  patterns: string[];
  sort: 'path' | 'name';
  manifestSpan: SourceSpan;
  fieldPath: string;
  binary?: boolean;
}

export interface WorkspaceSnapshot {
  /** Manifest-relative path, normally "bot.yaml" */
  manifestPath: string;
  /** Raw UTF-8 text of bot.yaml */
  manifestRaw: string;
  /** Map of manifest-relative forward-slash path -> UTF-8 text */
  files: Record<string, string>;
  /** Map of manifest-relative forward-slash path -> raw binary bytes (for assets) */
  binaryFiles?: Record<string, Uint8Array>;
  /** Resolved file list per input spec id (in adapter-sorted, deduplicated order). */
  resolvedGlobs?: Record<string, string[]>;
  /** Missing configured inputs detected by the adapter (mapped to project errors). */
  missingInputs?: Array<{
    specId: string;
    patterns: string[];
    manifestSpan: SourceSpan;
    fieldPath: string;
  }>;
}

export interface Tokenizer {
  readonly name: string;
  readonly approximate: boolean;
  countTokens(text: string): number;
}

export interface ArtifactFile {
  kind: 'card' | 'lorebook' | 'regex' | 'charx' | 'module-charx' | 'risum';
  filename: string;
  content: string | Uint8Array;
  binary?: boolean;
}

export interface ProbeMessage {
  role: 'user' | 'assistant' | 'char' | 'system';
  content: string;
}

export interface ProbeInput {
  messages: ProbeMessage[];
  toggles?: Record<string, string>;
  variables?: Record<string, string>;
  seed?: number;
  greetingIndex?: number;
  userName?: string;
  charName?: string;
}

export interface ProbeEntryResult {
  id: string;
  uid: string;
  title: string;
  order: number;
  exportIndex: number;
  reasons: string[];
  evaluatedText: string;
  emptyEvaluatedBody: boolean;
  estimatedTokens: number;
  approximateTokens: boolean;
  unevaluated: string[];
  placement: Record<string, string | number | boolean>;
  unsimulated: string[];
}

export interface ProbeResult {
  matched: ProbeEntryResult[];
  totalTokens: number;
  approximateTokens: boolean;
  tokenizerName: string;
  seed: number;
}

export interface CompileOptions {
  timestamp?: number;
  timestampWarning?: string;
  tokenizer?: Tokenizer;
  includeCharx?: boolean;
  includeModuleCharx?: boolean;
  includeRisum?: boolean;
}

export interface CompileResult {
  ir: BotIR | null;
  diagnostics: Diagnostic[];
  summary: { error: number; warn: number; info: number };
  hasErrors: boolean;
  artifacts: ArtifactFile[] | null;
  outputFilenames: {
    card: string;
    lorebook: string;
    regex: string;
    charx?: string;
    moduleCharx?: string;
    risum?: string;
  } | null;
}
