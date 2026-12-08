import type {
  BotIR,
  BudgetScenarioReport,
  Diagnostic,
  ProbeResult,
  RegexSimMode,
  RegexSimResult,
  RisuHtmlPreviewResult,
} from '@tome/core';

export interface StudioBuildOutcome {
  ok: boolean;
  written?: string[];
  warnings?: Diagnostic[];
  error?: string;
  builtAt: string;
  revision: number;
}

export interface StudioGovernanceDocs {
  agentGuides: string[];
  adrs: string[];
  worldDocs: string[];
  otherDocs: string[];
}

export interface StudioWorkspaceFiles {
  descriptionFile?: string;
  creatorNotesFile?: string;
  togglesFile?: string;
  defaultVariablesFile?: string;
  styleFiles: string[];
  greetingFiles: string[];
  scriptFiles: string[];
  sources: Array<{
    id: string;
    format: 'frontmatter' | 'heading-blocks' | 'whole-file';
    files: string[];
  }>;
  docs: StudioGovernanceDocs;
}

export interface StudioWorkspaceState {
  revision: number;
  targetDir: string;
  status: 'valid' | 'invalid';
  /** True when the current workspace has errors and a previous valid preview is being shown. */
  stale: boolean;
  buildEnabled: boolean;
  diagnostics: Diagnostic[];
  summary: { error: number; warn: number; info: number };
  operationalError?: string;
  /** Latest valid IR (either from current revision or retained stale preview). */
  ir: BotIR | null;
  workspaceFiles: StudioWorkspaceFiles;
  budget: BudgetScenarioReport[];
  outputFilenames: { card: string; lorebook: string; regex: string } | null;
  lastBuild: StudioBuildOutcome | null;
  updatedAt: string;
}

export interface StudioPreviewRequest {
  text: string;
  mode: RegexSimMode;
  toggles?: Record<string, string>;
  variables?: Record<string, string>;
  seed?: number;
  userName?: string;
  charName?: string;
}

export interface StudioPreviewResponse {
  revision: number;
  stale: boolean;
  regex: RegexSimResult;
  html: RisuHtmlPreviewResult;
}

export interface StudioProbeResponse {
  revision: number;
  stale: boolean;
  probe: ProbeResult;
}

export interface SaveEntryRequest {
  uid: string;
  title?: string;
  keys?: string[];
  secondaryKeys?: string[];
  selective?: boolean;
  order?: number;
  alwaysActive?: boolean;
  useRegex?: boolean;
  caseSensitive?: boolean;
  toggle?: string;
  folderId?: string | null;
  links?: string[];
  body: string;
}

export interface CreateEntryRequest {
  sourceId: string;
  /** Manifest-relative file path to create (frontmatter/new heading file) or append to (existing heading-blocks file) */
  targetFile: string;
  id?: string;
  title: string;
  keys: string[];
  order: number;
  alwaysActive: boolean;
  toggle?: string;
  folderId?: string | null;
  body: string;
}

export interface SaveFileRequest {
  path: string;
  content: string;
}

export interface SaveCardMetaRequest {
  name: string;
  nickname?: string;
  version?: string;
  creator?: string;
  tags?: string[];
}

export interface CreateGreetingRequest {
  filename: string;
  content: string;
}

export interface DeleteEntryRequest {
  uid: string;
}

export interface CreateAdrRequest {
  title: string;
  slug?: string;
  context?: string;
  decision?: string;
}

export interface AiContextBundleResponse {
  revision: number;
  markdown: string;
  includedFiles: string[];
}

export type StudioWsMessage = {
  type: 'state';
  payload: StudioWorkspaceState;
};
