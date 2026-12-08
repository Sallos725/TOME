import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chokidar, { type FSWatcher } from 'chokidar';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  analyzeDocsSync,
  buildDefaultToggleMap,
  compileProject,
  computeBudgetReport,
  getTokenizer,
  parseManifest,
  prepareRisuHtmlPreview,
  probeBotIR,
  simulateRegexScripts,
  type BotIR,
  type ProbeInput,
} from '@tome/core';
import {
  loadAiStoredConfig,
  saveAiConfig,
  toPublicAiConfig,
  type AiConfigUpdateInput,
} from './ai-config.js';
import {
  buildAuthoringSystemPrompt,
  callAiProvider,
  detectInstalledAgentClis,
  testAiConnection,
} from './ai-provider.js';
import {
  deleteWorkspaceAssets,
  getAssetMimeType,
  isAllowedAssetPath,
  listWorkspaceAssets,
  renameWorkspaceAsset,
  setWorkspaceIcon,
  uploadWorkspaceAsset,
} from './assets.js';
import {
  loadNaiStoredConfig,
  resolveEffectiveNaiToken,
  saveNaiConfig,
  toPublicNaiConfig,
  type NaiConfigUpdateInput,
  type NaiModelVersion,
  type NaiNoiseSchedule,
  type NaiQualityPreset,
  type NaiSampler,
  type NaiUcPreset,
} from './forge/nai-config.js';
import {
  expandPromptChunks,
  fetchNaiAccountStatus,
  generateNaiImage,
  NAI_MODEL_SPECS,
  type NaiCharacterPromptInput,
} from './forge/nai-client.js';
import {
  deleteForgeDrafts,
  loadForgeProject,
  promoteForgeDraftToAsset,
  readForgeDraftBytes,
  saveForgeDraft,
  saveForgeProject,
  type ForgeDraftItem,
  type ForgeProject,
} from './forge/forge-store.js';
import {
  importSdStudioPresetIntoProject,
  type SdStudioImportOptions,
} from './forge/sdstudio-import.js';
import {
  listBundledRisuReferences,
  loadSelectedBundledRisuReferences,
  readBundledRisuReference,
} from './risuai-spec.js';
import { computeLineDiff, dryRunProposedEdits, type FileDiffSummary } from './diff.js';
import {
  commitGitChanges,
  getGitCommitDetail,
  getGitLog,
  getGitStatus,
  listGitWorktrees,
} from './git-service.js';
import {
  getDefaultImportBaseDir,
  importPackageToWorkspace,
  initStarterWorkspace,
  listWorkspaces,
  registerWorkspacePath,
  removeWorkspacePath,
  type InitWorkspaceRequest,
} from './workspaces.js';
import type {
  AiApplyRequest,
  AiApplyResponse,
  AiChatRequest,
  AiChatResponse,
  AiContextBundleResponse,
  CreateAdrRequest,
  CreateEntryRequest,
  CreateGreetingRequest,
  DeleteEntryRequest,
  ProposedFileEdit,
  SaveCardMetaRequest,
  SaveEntryRequest,
  SaveFileRequest,
  StudioBuildOutcome,
  StudioChangeRecord,
  StudioPreviewRequest,
  StudioPreviewResponse,
  StudioProbeResponse,
  StudioWorkspaceFiles,
  StudioWorkspaceState,
  StudioWsMessage,
} from './types.js';
import {
  publishStudioArtifacts,
  readStudioWorkspaceSnapshot,
  resolveStudioTimestamp,
} from './workspace-io.js';
import {
  assertInsideWorkspace,
  buildAiContextBundle,
  createAdrWriteback,
  createAgentsGuideWriteback,
  createEntryWriteback,
  createGreetingWriteback,
  createSkillsDocWriteback,
  deleteEntryWriteback,
  discoverGovernanceDocs,
  readWorkspaceTextFile,
  saveCardMetaWriteback,
  saveEntryWriteback,
  writeWorkspaceTextFile,
} from './writeback.js';

const DEFAULT_WEB_DIST = process.env.TOME_STUDIO_WEB_DIR?.trim()
  ? path.resolve(process.env.TOME_STUDIO_WEB_DIR.trim())
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export interface StudioServerOptions {
  targetDir: string;
  outDir?: string;
  host?: string;
  port?: number;
  webDistDir?: string;
  watch?: boolean;
  debounceMs?: number;
  /** Optional test hook to inject artificial delay during refresh for stale-discard testing */
  beforeCompileHook?: (requestedRevision: number) => Promise<void>;
}

export interface RunningStudioServer {
  url: string;
  wsUrl: string;
  port: number;
  host: string;
  getState: () => StudioWorkspaceState;
  refresh: () => Promise<StudioWorkspaceState>;
  close: () => Promise<void>;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}

const MAX_IMPORT_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MiB safety limit for portrait-heavy .charx

async function readBinaryBody(req: IncomingMessage, maxBytes = MAX_IMPORT_UPLOAD_BYTES): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new Error(`Uploaded file exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MiB)`);
    }
    chunks.push(buf);
  }
  const merged = Buffer.concat(chunks);
  return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
}

export async function startStudioServer(
  options: StudioServerOptions,
): Promise<RunningStudioServer> {
  let targetDir = path.resolve(options.targetDir);
  let outDir = path.resolve(options.outDir ?? path.join(targetDir, 'dist'));
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4173;
  const webDistDir = options.webDistDir ?? DEFAULT_WEB_DIST;
  const debounceMs = options.debounceMs ?? 80;

  let requestedRevision = 0;
  let lastValidIr: BotIR | null = null;
  let lastBuild: StudioBuildOutcome | null = null;

  const emptyWorkspaceFiles: StudioWorkspaceFiles = {
    styleFiles: [],
    greetingFiles: [],
    scriptFiles: [],
    sources: [],
    docs: {
      agentGuides: [],
      skillDocs: [],
      adrs: [],
      worldDocs: [],
      otherDocs: [],
    },
  };

  const recentChanges: StudioChangeRecord[] = [];
  const pushChangeRecord = (
    source: 'ai' | 'studio',
    summary: string,
    files: FileDiffSummary[],
  ): StudioChangeRecord => {
    const rec: StudioChangeRecord = {
      id: `${Date.now()}-${randomBytes(3).toString('hex')}`,
      source,
      timestamp: new Date().toISOString(),
      summary,
      files,
    };
    recentChanges.unshift(rec);
    if (recentChanges.length > 25) recentChanges.length = 25;
    return rec;
  };

  const computeDiffsForProposed = async (
    edits: ProposedFileEdit[],
  ): Promise<FileDiffSummary[]> => {
    const diffs: FileDiffSummary[] = [];
    for (const edit of edits) {
      const { relPath } = assertInsideWorkspace(targetDir, edit.path);
      let before: string | null = null;
      try {
        const existing = await readWorkspaceTextFile(targetDir, relPath);
        before = existing.content;
      } catch {
        before = null;
      }
      diffs.push(computeLineDiff(relPath, before, edit.content));
    }
    return diffs;
  };

  let state: StudioWorkspaceState = {
    revision: 0,
    targetDir,
    status: 'invalid',
    stale: false,
    buildEnabled: false,
    diagnostics: [],
    summary: { error: 0, warn: 0, info: 0 },
    ir: null,
    workspaceFiles: emptyWorkspaceFiles,
    budget: [],
    outputFilenames: null,
    lastBuild: null,
    updatedAt: new Date().toISOString(),
  };

  const clients = new Set<WebSocket>();

  const broadcastState = (next: StudioWorkspaceState) => {
    const msg: StudioWsMessage = { type: 'state', payload: next };
    const serialized = JSON.stringify(msg);
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) {
        ws.send(serialized);
      }
    }
  };

  const refresh = async (): Promise<StudioWorkspaceState> => {
    const myRevision = ++requestedRevision;
    if (options.beforeCompileHook) {
      await options.beforeCompileHook(myRevision);
    }

    let nextState: StudioWorkspaceState;
    try {
      const loaded = await readStudioWorkspaceSnapshot(targetDir);
      const aiCfg = await loadAiStoredConfig();
      const activeTokenizer = getTokenizer(aiCfg.tokenizer);
      const compiled = compileProject(loaded.snapshot, { tokenizer: activeTokenizer });
      const governanceDocs = await discoverGovernanceDocs(targetDir);

      // Discard slow refresh if a newer revision has already been requested
      if (myRevision !== requestedRevision) {
        return state;
      }

      const globs = loaded.snapshot.resolvedGlobs ?? {};
      const extractWorkspaceFiles = (ir: BotIR | null): StudioWorkspaceFiles => {
        if (!ir) return { ...state.workspaceFiles, docs: governanceDocs };
        const scriptFiles: string[] = [];
        for (let i = 0; i < ir.manifest.scripts.length; i++) {
          scriptFiles.push(...(globs[`scripts:${i}`] ?? []));
        }
        return {
          descriptionFile:
            typeof ir.manifest.card.description === 'object'
              ? ir.manifest.card.description.file
              : undefined,
          creatorNotesFile:
            typeof ir.manifest.card.creatorNotes === 'object'
              ? ir.manifest.card.creatorNotes.file
              : undefined,
          togglesFile:
            typeof ir.manifest.card.toggles === 'object'
              ? ir.manifest.card.toggles.file
              : undefined,
          defaultVariablesFile:
            typeof ir.manifest.card.defaultVariables === 'object'
              ? ir.manifest.card.defaultVariables.file
              : undefined,
          styleFiles: globs['card.style'] ?? [],
          greetingFiles: globs['card.greetings'] ?? [],
          scriptFiles,
          sources: ir.manifest.sources.map((s) => ({
            id: s.id,
            format: s.format,
            files: globs[`source:${s.id}`] ?? [],
          })),
          docs: governanceDocs,
        };
      };

      const sanitizeIrForTransport = (ir: BotIR | null): BotIR | null => {
        if (!ir) return null;
        if (ir.assets.length === 0) return ir;
        return {
          ...ir,
          assets: ir.assets.map((a) => ({ ...a, bytes: new Uint8Array(0) })),
        };
      };

      if (!compiled.hasErrors && compiled.ir) {
        lastValidIr = sanitizeIrForTransport(compiled.ir);
        nextState = {
          revision: myRevision,
          targetDir,
          status: 'valid',
          stale: false,
          buildEnabled: true,
          diagnostics: compiled.diagnostics,
          summary: compiled.summary,
          ir: lastValidIr,
          workspaceFiles: extractWorkspaceFiles(lastValidIr),
          budget: computeBudgetReport(compiled.ir, activeTokenizer),
          outputFilenames: compiled.outputFilenames,
          lastBuild,
          updatedAt: new Date().toISOString(),
        };
      } else {
        const previewIr = lastValidIr;
        nextState = {
          revision: myRevision,
          targetDir,
          status: 'invalid',
          stale: previewIr !== null,
          buildEnabled: false,
          diagnostics: compiled.diagnostics,
          summary: compiled.summary,
          ir: previewIr,
          workspaceFiles: extractWorkspaceFiles(previewIr),
          budget: previewIr ? computeBudgetReport(previewIr, activeTokenizer) : [],
          outputFilenames: compiled.outputFilenames,
          lastBuild,
          updatedAt: new Date().toISOString(),
        };
      }
    } catch (err) {
      if (myRevision !== requestedRevision) {
        return state;
      }
      const message = err instanceof Error ? err.message : String(err);
      nextState = {
        revision: myRevision,
        targetDir,
        status: 'invalid',
        stale: lastValidIr !== null,
        buildEnabled: false,
        diagnostics: [],
        summary: { error: 1, warn: 0, info: 0 },
        operationalError: message,
        ir: lastValidIr,
        workspaceFiles: state.workspaceFiles,
        budget: lastValidIr ? computeBudgetReport(lastValidIr) : [],
        outputFilenames: null,
        lastBuild,
        updatedAt: new Date().toISOString(),
      };
    }

    state = nextState;
    broadcastState(state);
    return state;
  };

  // Initial refresh & register workspace in ~/.tome/workspaces.json
  await refresh();
  await registerWorkspacePath(targetDir, state.ir?.card.name).catch(() => {});

  // File watcher excluding generated outputs & VCS/deps (rebindable on workspace switch)
  let watcher: FSWatcher | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const startWatcher = () => {
    if (options.watch === false) return;
    const absOutNorm = path.resolve(outDir);
    const currentDir = targetDir;
    watcher = chokidar.watch(currentDir, {
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 50,
        pollInterval: 20,
      },
      ignored: (watchPath: string) => {
        const abs = path.resolve(watchPath);
        if (abs === absOutNorm || abs.startsWith(`${absOutNorm}${path.sep}`)) {
          return true;
        }
        const rel = path.relative(currentDir, abs).replace(/\\/g, '/');
        if (!rel || rel.startsWith('..')) return false;
        const segments = rel.split('/');
        if (
          segments.includes('.git') ||
          segments.includes('node_modules') ||
          segments.includes('dist') ||
          segments.includes('.tome-forge')
        ) {
          return true;
        }
        const base = path.basename(abs);
        if (base === '.tome-build.lock' || base.startsWith('.tome-tmp-')) {
          return true;
        }
        return false;
      },
    });

    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void refresh();
      }, debounceMs);
    };

    watcher.on('add', scheduleRefresh);
    watcher.on('change', scheduleRefresh);
    watcher.on('unlink', scheduleRefresh);
    watcher.on('addDir', scheduleRefresh);
    watcher.on('unlinkDir', scheduleRefresh);
  };

  const switchWorkspace = async (nextDirRaw: string): Promise<StudioWorkspaceState> => {
    const absNext = path.resolve(nextDirRaw.trim());
    if (!existsSync(absNext)) {
      throw new Error(`Directory "${absNext}" does not exist`);
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (watcher) {
      await watcher.close();
      watcher = null;
    }
    targetDir = absNext;
    outDir = path.resolve(path.join(targetDir, 'dist'));
    lastValidIr = null;
    lastBuild = null;
    recentChanges.length = 0;

    const latest = await refresh();
    await registerWorkspacePath(targetDir, latest.ir?.card.name).catch(() => {});
    startWatcher();
    return latest;
  };

  startWatcher();

  const server: Server = createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
    const pathname = reqUrl.pathname;

    try {
      // --- API routes ---
      if (pathname === '/api/state' && req.method === 'GET') {
        sendJson(res, 200, state);
        return;
      }

      if (pathname === '/api/refresh' && req.method === 'POST') {
        const latest = await refresh();
        sendJson(res, 200, latest);
        return;
      }

      if (pathname === '/api/file' && req.method === 'GET') {
        const relPath = reqUrl.searchParams.get('path') ?? '';
        try {
          const data = await readWorkspaceTextFile(targetDir, relPath);
          sendJson(res, 200, data);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/save/file' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as SaveFileRequest;
          const diffs = await computeDiffsForProposed([
            { path: body.path, content: body.content },
          ]);
          const resWrite = await writeWorkspaceTextFile(targetDir, body.path, body.content);
          pushChangeRecord('studio', `파일 수정: ${resWrite.path}`, diffs);
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resWrite, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/save/entry' && req.method === 'POST') {
        if (!state.ir) {
          sendJson(res, 409, { ok: false, error: 'No valid workspace IR available' });
          return;
        }
        try {
          const body = (await readJsonBody(req)) as SaveEntryRequest;
          const targetEntry = state.ir.lorebook.entries.find((e) => e.uid === body.uid);
          let beforeContent: string | null = null;
          if (targetEntry) {
            beforeContent = await readWorkspaceTextFile(targetDir, targetEntry.origin.file)
              .then((r) => r.content)
              .catch(() => null);
          }
          const resWrite = await saveEntryWriteback(targetDir, state.ir, body);
          const afterContent = await readWorkspaceTextFile(targetDir, resWrite.path)
            .then((r) => r.content)
            .catch(() => '');
          pushChangeRecord(
            'studio',
            `로어북 편집: ${targetEntry?.title ?? resWrite.path}`,
            [computeLineDiff(resWrite.path, beforeContent, afterContent)],
          );
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resWrite, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/create/entry' && req.method === 'POST') {
        if (!state.ir) {
          sendJson(res, 409, { ok: false, error: 'No valid workspace IR available' });
          return;
        }
        try {
          const body = (await readJsonBody(req)) as CreateEntryRequest;
          const resWrite = await createEntryWriteback(targetDir, state.ir, body);
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resWrite, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/save/card-meta' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as SaveCardMetaRequest;
          const resWrite = await saveCardMetaWriteback(targetDir, body);
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resWrite, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/create/greeting' && req.method === 'POST') {
        if (!state.ir) {
          sendJson(res, 409, { ok: false, error: 'No valid workspace IR available' });
          return;
        }
        try {
          const body = (await readJsonBody(req)) as CreateGreetingRequest;
          const resWrite = await createGreetingWriteback(
            targetDir,
            state.ir,
            state.workspaceFiles.greetingFiles,
            body,
          );
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resWrite, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/delete/entry' && req.method === 'POST') {
        if (!state.ir) {
          sendJson(res, 409, { ok: false, error: 'No valid workspace IR available' });
          return;
        }
        try {
          const body = (await readJsonBody(req)) as DeleteEntryRequest;
          const resDel = await deleteEntryWriteback(targetDir, state.ir, body.uid);
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resDel, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/create/adr' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as CreateAdrRequest;
          const resAdr = await createAdrWriteback(targetDir, body);
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resAdr, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/create/agents-guide' && req.method === 'POST') {
        try {
          const resGuide = await createAgentsGuideWriteback(targetDir, state.ir);
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resGuide, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/create/skills-doc' && req.method === 'POST') {
        try {
          const resSkill = await createSkillsDocWriteback(targetDir, state.ir);
          const latest = await refresh();
          sendJson(res, 200, { ok: true, ...resSkill, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/ai-context' && req.method === 'GET') {
        const bundle = await buildAiContextBundle(
          targetDir,
          state.ir,
          state.workspaceFiles.docs,
        );
        const resp: AiContextBundleResponse = {
          revision: state.revision,
          markdown: bundle.markdown,
          includedFiles: bundle.includedFiles,
        };
        sendJson(res, 200, resp);
        return;
      }

      // --- AI Provider Config (strictly machine-local ~/.tome/ai-config.json) ---
      if (pathname === '/api/ai/config' && req.method === 'GET') {
        const cfg = await loadAiStoredConfig();
        sendJson(res, 200, toPublicAiConfig(cfg));
        return;
      }

      if (pathname === '/api/ai/config' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as AiConfigUpdateInput;
          const prev = await loadAiStoredConfig();
          const pub = await saveAiConfig(body);
          if (prev.tokenizer !== pub.tokenizer) {
            await refresh();
          }
          sendJson(res, 200, { ok: true, config: pub });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/ai/cli-detect' && req.method === 'GET') {
        const clis = await detectInstalledAgentClis();
        sendJson(res, 200, { clis });
        return;
      }

      if (pathname === '/api/ai/test' && req.method === 'POST') {
        try {
          const cfg = await loadAiStoredConfig();
          const result = await testAiConnection(cfg, { cwd: targetDir });
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/ai/preview-diff' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { edits?: ProposedFileEdit[] };
          const edits = Array.isArray(body.edits) ? body.edits : [];
          const diffs = await computeDiffsForProposed(edits);
          const loaded = await readStudioWorkspaceSnapshot(targetDir);
          const dryRun = dryRunProposedEdits(loaded.snapshot, edits);
          sendJson(res, 200, { diffs, dryRun });
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/risu-refs' && req.method === 'GET') {
        sendJson(res, 200, { topics: listBundledRisuReferences() });
        return;
      }

      if (pathname.startsWith('/api/risu-refs/') && req.method === 'GET') {
        const topicId = decodeURIComponent(pathname.slice('/api/risu-refs/'.length));
        const doc = await readBundledRisuReference(topicId);
        if (!doc) {
          sendJson(res, 404, { error: `Unknown RisuAI reference topic "${topicId}"` });
          return;
        }
        sendJson(res, 200, doc);
        return;
      }

      if (pathname === '/api/ai/chat' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as AiChatRequest;
          const cfg = await loadAiStoredConfig();
          const bundle = await buildAiContextBundle(
            targetDir,
            state.ir,
            state.workspaceFiles.docs,
            {
              includeAgents: body.includeAgents ?? true,
              includeSkills: body.includeSkills ?? true,
              includeAdrs: body.includeAdrs ?? true,
              includeWorld: body.includeWorld ?? true,
              activeFilePath: body.activeFilePath,
            },
          );
          const activeRefIds =
            body.selectedRisuRefs !== undefined ? body.selectedRisuRefs : cfg.selectedRisuRefs;
          const loadedRefs = await loadSelectedBundledRisuReferences(activeRefIds);
          const systemPrompt = buildAuthoringSystemPrompt(bundle.markdown, {
            customSystemPrompt:
              body.customSystemPrompt !== undefined
                ? body.customSystemPrompt
                : cfg.customSystemPrompt,
            systemPromptMode: body.systemPromptMode ?? cfg.systemPromptMode,
            includeEditProtocol: body.includeEditProtocol ?? cfg.includeEditProtocol,
            includeBuiltInRisuSpec: body.includeBuiltInRisuSpec ?? cfg.includeBuiltInRisuSpec,
            bundledRefsMarkdown: loadedRefs.markdown,
          });
          const completion = await callAiProvider(
            cfg,
            systemPrompt,
            Array.isArray(body.messages) ? body.messages : [],
            {
              cwd: targetDir,
              postHistoryPrompt:
                body.postHistoryPrompt !== undefined
                  ? body.postHistoryPrompt
                  : cfg.postHistoryPrompt,
            },
          );
          if (cfg.provider === 'local-cli' && cfg.cliMode === 'direct-edit') {
            await refresh();
          }

          let diffs: FileDiffSummary[] = [];
          let dryRun = null;
          if (completion.proposedEdits.length > 0) {
            diffs = await computeDiffsForProposed(completion.proposedEdits);
            const loaded = await readStudioWorkspaceSnapshot(targetDir);
            dryRun = dryRunProposedEdits(loaded.snapshot, completion.proposedEdits);
          }

          const resp: AiChatResponse = {
            replyText: completion.replyText,
            model: completion.model,
            proposedEdits: completion.proposedEdits,
            diffs,
            dryRun,
            contextFiles: bundle.includedFiles,
          };
          sendJson(res, 200, resp);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/ai/apply' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as AiApplyRequest;
          const edits = Array.isArray(body.edits) ? body.edits : [];
          if (edits.length === 0) {
            sendJson(res, 400, { ok: false, error: 'No edits selected to apply' });
            return;
          }
          const diffs = await computeDiffsForProposed(edits);
          const appliedPaths: string[] = [];
          for (const edit of edits) {
            const written = await writeWorkspaceTextFile(targetDir, edit.path, edit.content);
            appliedPaths.push(written.path);
          }
          const changeRecord = pushChangeRecord(
            'ai',
            body.summary?.trim() || `AI 수정 적용 (${appliedPaths.join(', ')})`,
            diffs,
          );
          const latest = await refresh();
          const resp: AiApplyResponse = {
            ok: true,
            appliedPaths,
            changeRecord,
            state: latest,
          };
          sendJson(res, 200, resp);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/changes' && req.method === 'GET') {
        sendJson(res, 200, { changes: recentChanges });
        return;
      }

      // --- Git Status, Diff, Log & Atomic Commit ---
      if (pathname === '/api/git/status' && req.method === 'GET') {
        const status = await getGitStatus(targetDir);
        sendJson(res, 200, status);
        return;
      }

      if (pathname === '/api/git/log' && req.method === 'GET') {
        const limitParam = Number(reqUrl.searchParams.get('limit') ?? '30');
        const log = await getGitLog(targetDir, Number.isFinite(limitParam) ? limitParam : 30);
        sendJson(res, 200, log);
        return;
      }

      if (pathname === '/api/git/commit' && req.method === 'GET') {
        const hash = reqUrl.searchParams.get('hash') ?? '';
        try {
          const detail = await getGitCommitDetail(targetDir, hash);
          sendJson(res, 200, detail);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/git/commit' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { files?: string[]; message?: string };
          const result = await commitGitChanges(
            targetDir,
            Array.isArray(body.files) ? body.files : [],
            body.message ?? '',
          );
          const status = await getGitStatus(targetDir);
          sendJson(res, 200, { ok: true, commit: result, status });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      // --- Docs Sync & Roster Matrix Audit (world/ <-> bot/) ---
      if (pathname === '/api/docs-sync' && req.method === 'GET') {
        if (!state.ir) {
          sendJson(res, 409, { error: 'No valid workspace IR available' });
          return;
        }
        try {
          const worldDocs: Record<string, string> = {};
          for (const rel of state.workspaceFiles.docs.worldDocs) {
            try {
              const { absPath } = assertInsideWorkspace(targetDir, rel);
              worldDocs[rel] = await readFile(absPath, 'utf8');
            } catch {
              // ignore unreadable doc
            }
          }
          const aiCfg = await loadAiStoredConfig();
          const report = analyzeDocsSync(state.ir, worldDocs, getTokenizer(aiCfg.tokenizer));
          sendJson(res, 200, report);
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/git/worktrees' && req.method === 'GET') {
        try {
          const wt = await listGitWorktrees(targetDir);
          sendJson(res, 200, wt);
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      // --- Multi-Project Workspace Registry & Hot-Switching ---
      if (pathname === '/api/workspaces' && req.method === 'GET') {
        const workspaces = await listWorkspaces(targetDir);
        sendJson(res, 200, {
          current: targetDir,
          defaultImportBaseDir: getDefaultImportBaseDir(),
          workspaces,
        });
        return;
      }

      if (pathname === '/api/workspaces/register' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { path?: string; name?: string };
          if (!body.path || !existsSync(path.resolve(body.path))) {
            sendJson(res, 400, { ok: false, error: `Directory "${body.path ?? ''}" does not exist` });
            return;
          }
          await registerWorkspacePath(body.path, body.name);
          const workspaces = await listWorkspaces(targetDir);
          sendJson(res, 200, { ok: true, workspaces });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/workspaces/switch' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { path?: string };
          if (!body.path) {
            sendJson(res, 400, { ok: false, error: 'Missing target path' });
            return;
          }
          const nextState = await switchWorkspace(body.path);
          const workspaces = await listWorkspaces(targetDir);
          sendJson(res, 200, { ok: true, state: nextState, workspaces });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/workspaces/remove' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { path?: string };
          if (!body.path) {
            sendJson(res, 400, { ok: false, error: 'Missing path' });
            return;
          }
          await removeWorkspacePath(body.path);
          const workspaces = await listWorkspaces(targetDir);
          sendJson(res, 200, { ok: true, workspaces });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/workspaces/init' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as InitWorkspaceRequest;
          const created = await initStarterWorkspace(body);
          const nextState = await switchWorkspace(created.path);
          const workspaces = await listWorkspaces(targetDir);
          sendJson(res, 200, { ok: true, created, state: nextState, workspaces });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/workspaces/import' && req.method === 'POST') {
        try {
          const filename = reqUrl.searchParams.get('filename')?.trim() || '';
          const directory = reqUrl.searchParams.get('directory')?.trim() || undefined;
          const idOverride = reqUrl.searchParams.get('id')?.trim() || undefined;
          const force = reqUrl.searchParams.get('force') === '1' || reqUrl.searchParams.get('force') === 'true';
          const initGit = reqUrl.searchParams.get('initGit') !== '0' && reqUrl.searchParams.get('initGit') !== 'false';
          if (!filename) {
            sendJson(res, 400, { ok: false, error: 'Missing ?filename= query parameter' });
            return;
          }
          const bytes = await readBinaryBody(req);
          const imported = await importPackageToWorkspace({
            filename,
            bytes,
            directory,
            idOverride,
            force,
            initGit,
          });
          const nextState = await switchWorkspace(imported.path);
          const workspaces = await listWorkspaces(targetDir);
          sendJson(res, 200, { ok: true, imported, state: nextState, workspaces });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      // --- Git-Native Asset Gallery & Manager APIs ---
      if (pathname === '/api/assets' && req.method === 'GET') {
        try {
          const list = await listWorkspaceAssets(targetDir, state.ir);
          sendJson(res, 200, list);
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/assets/file' && req.method === 'GET') {
        const relParam = reqUrl.searchParams.get('path')?.trim() ?? '';
        if (!relParam) {
          sendJson(res, 400, { error: 'Missing ?path= query parameter' });
          return;
        }
        try {
          const { absPath, relPath } = assertInsideWorkspace(targetDir, relParam);
          if (!isAllowedAssetPath(relPath, state.ir)) {
            sendJson(res, 403, { error: `Path "${relPath}" is not a workspace asset` });
            return;
          }
          if (!existsSync(absPath)) {
            sendJson(res, 404, { error: `Asset "${relPath}" not found` });
            return;
          }
          const bytes = await readFile(absPath);
          res.writeHead(200, {
            'Content-Type': getAssetMimeType(relPath),
            'Content-Length': String(bytes.byteLength),
            'Cache-Control': 'no-store',
          });
          res.end(bytes);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/assets/upload' && req.method === 'POST') {
        try {
          const filename = reqUrl.searchParams.get('filename')?.trim() ?? '';
          const subdir = reqUrl.searchParams.get('subdir')?.trim() || undefined;
          const setAsIcon =
            reqUrl.searchParams.get('setAsIcon') === '1' ||
            reqUrl.searchParams.get('setAsIcon') === 'true';
          const replacePath = reqUrl.searchParams.get('replacePath')?.trim() || undefined;
          if (!filename && !replacePath) {
            sendJson(res, 400, { ok: false, error: 'Missing ?filename= or ?replacePath= query parameter' });
            return;
          }
          const bytes = await readBinaryBody(req, 50 * 1024 * 1024);
          const uploaded = await uploadWorkspaceAsset(targetDir, state.ir, {
            filename: filename || path.basename(replacePath ?? 'asset.bin'),
            bytes,
            subdir,
            setAsIcon,
            replacePath,
          });
          const latest = await refresh();
          const assets = await listWorkspaceAssets(targetDir, latest.ir);
          sendJson(res, 200, { ok: true, relPath: uploaded.relPath, assets, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/assets/set-icon' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { path?: string };
          if (!body.path) {
            sendJson(res, 400, { ok: false, error: 'Missing asset path' });
            return;
          }
          const resIcon = await setWorkspaceIcon(targetDir, state.ir, body.path);
          const latest = await refresh();
          const assets = await listWorkspaceAssets(targetDir, latest.ir);
          sendJson(res, 200, { ok: true, iconPath: resIcon.iconPath, assets, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/assets/rename' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { fromPath?: string; newFilename?: string };
          if (!body.fromPath || !body.newFilename) {
            sendJson(res, 400, { ok: false, error: 'Missing fromPath or newFilename' });
            return;
          }
          const resRename = await renameWorkspaceAsset(
            targetDir,
            state.ir,
            body.fromPath,
            body.newFilename,
          );
          const latest = await refresh();
          const assets = await listWorkspaceAssets(targetDir, latest.ir);
          sendJson(res, 200, {
            ok: true,
            fromPath: resRename.fromPath,
            toPath: resRename.toPath,
            assets,
            state: latest,
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/assets/delete' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { paths?: string[] };
          if (!Array.isArray(body.paths) || body.paths.length === 0) {
            sendJson(res, 400, { ok: false, error: 'Missing paths array' });
            return;
          }
          const resDel = await deleteWorkspaceAssets(targetDir, state.ir, body.paths);
          const latest = await refresh();
          const assets = await listWorkspaceAssets(targetDir, latest.ir);
          sendJson(res, 200, { ok: true, deleted: resDel.deleted, assets, state: latest });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      // --- TOME Asset Forge (NovelAI Image Generation & Draft Worldcup) ---
      if (pathname === '/api/forge/config' && req.method === 'GET') {
        const cfg = await loadNaiStoredConfig();
        sendJson(res, 200, {
          config: toPublicNaiConfig(cfg),
          models: Object.values(NAI_MODEL_SPECS),
        });
        return;
      }

      if (pathname === '/api/forge/config' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as NaiConfigUpdateInput;
          const pub = await saveNaiConfig(body);
          sendJson(res, 200, { ok: true, config: pub });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/test-token' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { naiToken?: string };
          const cfg = await loadNaiStoredConfig();
          const token = body.naiToken?.trim() || resolveEffectiveNaiToken(cfg).token;
          const status = await fetchNaiAccountStatus(token);
          sendJson(res, 200, status);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/project' && req.method === 'GET') {
        try {
          const project = await loadForgeProject(targetDir, state.ir);
          sendJson(res, 200, project);
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/project' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as ForgeProject;
          const saved = await saveForgeProject(targetDir, body);
          sendJson(res, 200, { ok: true, project: saved });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/import-sdstudio' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as {
            rawJson?: string;
            mode?: 'replace' | 'merge';
            importGlobalPrompts?: boolean;
            subdir?: string;
          };
          if (!body.rawJson || typeof body.rawJson !== 'string') {
            sendJson(res, 400, { ok: false, error: 'Missing rawJson payload' });
            return;
          }
          const current = await loadForgeProject(targetDir, state.ir);
          const opts: SdStudioImportOptions = {
            mode: body.mode === 'merge' ? 'merge' : 'replace',
            importGlobalPrompts: body.importGlobalPrompts !== false,
            subdir: body.subdir,
          };
          const imported = importSdStudioPresetIntoProject(current, body.rawJson, opts);
          const saved = await saveForgeProject(targetDir, imported.project);
          sendJson(res, 200, { ok: true, summary: imported.summary, project: saved });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/generate' && req.method === 'POST') {
        const abortCtrl = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) abortCtrl.abort();
        });
        try {
          const body = (await readJsonBody(req)) as {
            sceneId?: string;
            prompt?: string;
            promptVariants?: string[];
            negativePrompt?: string;
            width?: number;
            height?: number;
            count?: number;
            seed?: number;
            modelVersion?: NaiModelVersion;
            sampler?: NaiSampler;
            steps?: number;
            scale?: number;
            cfgRescale?: number;
            noiseSchedule?: NaiNoiseSchedule;
            qualityPreset?: NaiQualityPreset;
            ucPreset?: NaiUcPreset;
            varietyPlus?: boolean;
            transparentBackground?: boolean;
            characterPrompts?: NaiCharacterPromptInput[];
          };
          const cfg = await loadNaiStoredConfig();
          const resolved = resolveEffectiveNaiToken(cfg);
          if (!resolved.token) {
            sendJson(res, 400, { ok: false, error: 'NovelAI API token is not configured' });
            return;
          }

          const sceneId = body.sceneId?.trim() || 'scene-default';
          const count = Math.max(1, Math.min(4, Math.round(Number(body.count ?? 1)) || 1));
          const project = await loadForgeProject(targetDir, state.ir);
          const expandedPrompt = expandPromptChunks(body.prompt ?? '', project.chunks);
          const expandedNegative = expandPromptChunks(body.negativePrompt ?? '', project.chunks);

          const modelVersion = body.modelVersion ?? cfg.modelVersion;
          const width = Math.max(64, Math.round((Number(body.width ?? cfg.width) || cfg.width) / 64) * 64);
          const height = Math.max(64, Math.round((Number(body.height ?? cfg.height) || cfg.height) / 64) * 64);

          const createdDrafts: ForgeDraftItem[] = [];
          let latestProject = project;

          const expandedVariants = Array.isArray(body.promptVariants)
            ? body.promptVariants
                .map((v) => expandPromptChunks(v, project.chunks))
                .filter((v) => v.trim().length > 0)
            : [];

          for (let i = 0; i < count; i++) {
            if (abortCtrl.signal.aborted) break;
            const promptForIter =
              expandedVariants.length > 0
                ? expandedVariants[Math.floor(Math.random() * expandedVariants.length)]!
                : expandedPrompt;
            const gen = await generateNaiImage(
              resolved.token,
              {
                prompt: promptForIter,
                negativePrompt: expandedNegative,
                modelVersion,
                width,
                height,
                steps: body.steps ?? cfg.steps,
                scale: body.scale ?? cfg.scale,
                sampler: body.sampler ?? cfg.sampler,
                noiseSchedule: body.noiseSchedule ?? cfg.noiseSchedule,
                cfgRescale: body.cfgRescale ?? cfg.cfgRescale,
                qualityPreset: body.qualityPreset ?? cfg.qualityPreset,
                ucPreset: body.ucPreset ?? cfg.ucPreset,
                varietyPlus: body.varietyPlus ?? cfg.varietyPlus,
                transparentBackground: body.transparentBackground ?? cfg.transparentBackground,
                seed: i === 0 && typeof body.seed === 'number' && body.seed > 0 ? body.seed : undefined,
                characterPrompts: body.characterPrompts,
              },
              { signal: abortCtrl.signal },
            );

            const saved = await saveForgeDraft(targetDir, state.ir, {
              sceneId,
              bytes: gen.bytes,
              seed: gen.seed,
              modelId: gen.modelId,
              width,
              height,
              finalPrompt: gen.finalPrompt,
            });
            createdDrafts.push(saved.draft);
            latestProject = saved.project;
          }

          sendJson(res, 200, { ok: true, drafts: createdDrafts, project: latestProject });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/draft' && req.method === 'GET') {
        const sceneId = reqUrl.searchParams.get('sceneId')?.trim() ?? '';
        const file = reqUrl.searchParams.get('file')?.trim() ?? '';
        if (!sceneId || !file) {
          sendJson(res, 400, { error: 'Missing ?sceneId= or ?file= query parameter' });
          return;
        }
        try {
          const bytes = await readForgeDraftBytes(targetDir, sceneId, file);
          if (!bytes) {
            sendJson(res, 404, { error: 'Draft image not found' });
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Content-Length': String(bytes.byteLength),
            'Cache-Control': 'no-store',
          });
          res.end(bytes);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/draft/delete' && req.method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as {
            items?: Array<{ sceneId: string; filename: string }>;
          };
          if (!Array.isArray(body.items) || body.items.length === 0) {
            sendJson(res, 400, { ok: false, error: 'Missing items array' });
            return;
          }
          const resDel = await deleteForgeDrafts(targetDir, state.ir, body.items);
          sendJson(res, 200, { ok: true, ...resDel });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/forge/promote' && req.method === 'POST') {
        try {
          const sceneId = reqUrl.searchParams.get('sceneId')?.trim() ?? '';
          const draftFilename = reqUrl.searchParams.get('draftFilename')?.trim() ?? '';
          const targetFilename = reqUrl.searchParams.get('targetFilename')?.trim() ?? '';
          const subdir = reqUrl.searchParams.get('subdir')?.trim() || undefined;
          const setAsIcon =
            reqUrl.searchParams.get('setAsIcon') === '1' ||
            reqUrl.searchParams.get('setAsIcon') === 'true';

          if (!sceneId || !draftFilename || !targetFilename) {
            sendJson(res, 400, {
              ok: false,
              error: 'Missing sceneId, draftFilename, or targetFilename query parameter',
            });
            return;
          }

          const bodyBytes = await readBinaryBody(req, 50 * 1024 * 1024);
          const promoted = await promoteForgeDraftToAsset(targetDir, state.ir, {
            sceneId,
            draftFilename,
            targetFilename,
            subdir,
            setAsIcon,
            overrideBytes: bodyBytes.byteLength > 0 ? bodyBytes : undefined,
          });
          const latest = await refresh();
          const assets = await listWorkspaceAssets(targetDir, latest.ir);
          sendJson(res, 200, {
            ok: true,
            relPath: promoted.relPath,
            project: promoted.project,
            assets,
            state: latest,
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/probe' && req.method === 'POST') {
        if (!state.ir) {
          sendJson(res, 409, { error: 'No valid workspace IR available for probe' });
          return;
        }
        const body = (await readJsonBody(req)) as Partial<ProbeInput>;
        const aiCfg = await loadAiStoredConfig();
        const probe = probeBotIR(
          state.ir,
          {
            messages: Array.isArray(body.messages) ? body.messages : [],
            toggles: body.toggles ?? {},
            variables: body.variables ?? {},
            seed: typeof body.seed === 'number' ? body.seed : 0,
            greetingIndex: body.greetingIndex,
            userName: body.userName,
            charName: body.charName,
          },
          getTokenizer(aiCfg.tokenizer),
        );
        const resp: StudioProbeResponse = {
          revision: state.revision,
          stale: state.stale,
          probe,
        };
        sendJson(res, 200, resp);
        return;
      }

      if (pathname === '/api/preview' && req.method === 'POST') {
        if (!state.ir) {
          sendJson(res, 409, { error: 'No valid workspace IR available for preview' });
          return;
        }
        const body = (await readJsonBody(req)) as Partial<StudioPreviewRequest>;
        const mergedToggles = {
          ...buildDefaultToggleMap(state.ir.toggles),
          ...(body.toggles ?? {}),
        };
        const regexRes = simulateRegexScripts(state.ir.regex, body.text ?? '', {
          mode: body.mode ?? 'editdisplay',
          toggles: mergedToggles,
          variables: body.variables ?? {},
          seed: typeof body.seed === 'number' ? body.seed : 0,
          userName: body.userName,
          charName: body.charName ?? state.ir.card.name,
        });
        const htmlRes = prepareRisuHtmlPreview(
          regexRes.output,
          state.ir.card.backgroundHTML,
        );
        const resp: StudioPreviewResponse = {
          revision: state.revision,
          stale: state.stale,
          regex: regexRes,
          html: htmlRes,
        };
        sendJson(res, 200, resp);
        return;
      }

      if (pathname === '/api/export' && req.method === 'GET') {
        const format = reqUrl.searchParams.get('format') ?? 'auto';
        if (!['auto', 'charx', 'module-charx', 'risum'].includes(format)) {
          sendJson(res, 400, { error: `Unsupported export format "${format}"` });
          return;
        }
        const latest = await refresh();
        if (!latest.buildEnabled || latest.status !== 'valid') {
          sendJson(res, 400, {
            error: latest.operationalError ?? 'Export blocked by validation errors',
          });
          return;
        }
        try {
          const loaded = await readStudioWorkspaceSnapshot(targetDir);
          const preManifest = parseManifest(loaded.snapshot.manifestRaw, 'bot.yaml');
          if (preManifest.hasBlockingError || !preManifest.manifest) {
            throw new Error('Manifest validation failed');
          }
          const resolvedFormat =
            format === 'auto'
              ? preManifest.manifest.kind === 'module'
                ? 'module-charx'
                : 'charx'
              : format;
          const ts = resolveStudioTimestamp(
            targetDir,
            preManifest.manifest.build?.timestamp,
          );
          const compiled = compileProject(loaded.snapshot, {
            timestamp: ts.timestamp,
            timestampWarning: ts.warning,
            includeCharx: resolvedFormat === 'charx',
            includeModuleCharx: resolvedFormat === 'module-charx',
            includeRisum: resolvedFormat === 'risum',
          });
          const artifact = compiled.artifacts?.find((a) => a.kind === resolvedFormat);
          if (compiled.hasErrors || !artifact) {
            throw new Error(`Failed to generate ${resolvedFormat} artifact`);
          }
          const payload =
            typeof artifact.content === 'string'
              ? Buffer.from(artifact.content, 'utf8')
              : Buffer.from(artifact.content);
          const safeAscii = artifact.filename.replace(/[^\x20-\x7e"]/g, '_').replace(/"/g, '');
          const encodedName = encodeURIComponent(artifact.filename);
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(payload.length),
            'Content-Disposition': `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedName}`,
            'Cache-Control': 'no-store',
          });
          res.end(payload);
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (pathname === '/api/build' && req.method === 'POST') {
        const rawBuildOpts = await readJsonBody(req).catch(() => ({}));
        const buildOpts = (rawBuildOpts && typeof rawBuildOpts === 'object'
          ? rawBuildOpts
          : {}) as {
          includeCharx?: boolean;
          includeModuleCharx?: boolean;
          includeRisum?: boolean;
        };
        // Revalidate current disk files before writing any artifact (§8 M2 refresh contract)
        const latest = await refresh();
        if (!latest.buildEnabled || latest.status !== 'valid') {
          const outcome: StudioBuildOutcome = {
            ok: false,
            error: latest.operationalError ?? 'Build blocked by validation errors',
            builtAt: new Date().toISOString(),
            revision: latest.revision,
          };
          lastBuild = outcome;
          state = { ...state, lastBuild };
          broadcastState(state);
          sendJson(res, 400, outcome);
          return;
        }

        try {
          const loaded = await readStudioWorkspaceSnapshot(targetDir);
          const preManifest = parseManifest(loaded.snapshot.manifestRaw, 'bot.yaml');
          if (preManifest.hasBlockingError || !preManifest.manifest) {
            throw new Error('Manifest validation failed');
          }
          const ts = resolveStudioTimestamp(
            targetDir,
            preManifest.manifest.build?.timestamp,
          );
          const compiled = compileProject(loaded.snapshot, {
            timestamp: ts.timestamp,
            timestampWarning: ts.warning,
            includeCharx: Boolean(buildOpts.includeCharx),
            includeModuleCharx: Boolean(buildOpts.includeModuleCharx),
            includeRisum: Boolean(buildOpts.includeRisum),
          });
          if (compiled.hasErrors || !compiled.artifacts) {
            throw new Error('Validation failed during build');
          }
          const written = await publishStudioArtifacts(
            outDir,
            compiled.artifacts,
            loaded.inputAbsolutePaths,
          );
          const outcome: StudioBuildOutcome = {
            ok: true,
            written,
            warnings: compiled.diagnostics,
            builtAt: new Date().toISOString(),
            revision: latest.revision,
          };
          lastBuild = outcome;
          state = { ...state, lastBuild };
          broadcastState(state);
          sendJson(res, 200, outcome);
        } catch (err) {
          const outcome: StudioBuildOutcome = {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            builtAt: new Date().toISOString(),
            revision: latest.revision,
          };
          lastBuild = outcome;
          state = { ...state, lastBuild };
          broadcastState(state);
          sendJson(res, 500, outcome);
        }
        return;
      }

      // --- Static SPA serving ---
      if (req.method === 'GET' && existsSync(webDistDir)) {
        const cleanPath = pathname === '/' ? '/index.html' : pathname;
        let filePath = path.resolve(webDistDir, `.${cleanPath}`);
        if (!filePath.startsWith(webDistDir) || !existsSync(filePath)) {
          filePath = path.join(webDistDir, 'index.html');
        }
        if (existsSync(filePath)) {
          const ext = path.extname(filePath).toLowerCase();
          const content = await readFile(filePath);
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          });
          res.end(content);
          return;
        }
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
    if (reqUrl.pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        clients.add(ws);
        ws.on('close', () => clients.delete(ws));
        const initMsg: StudioWsMessage = { type: 'state', payload: state };
        ws.send(JSON.stringify(initMsg));
      });
    } else {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    url: `http://${host}:${actualPort}`,
    wsUrl: `ws://${host}:${actualPort}/ws`,
    port: actualPort,
    host,
    getState: () => state,
    refresh,
    close: async () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (watcher) await watcher.close();
      for (const ws of clients) ws.close();
      clients.clear();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
