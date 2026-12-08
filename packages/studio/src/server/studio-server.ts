import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chokidar, { type FSWatcher } from 'chokidar';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  buildDefaultToggleMap,
  compileProject,
  computeBudgetReport,
  parseManifest,
  prepareRisuHtmlPreview,
  probeBotIR,
  simulateRegexScripts,
  type BotIR,
  type ProbeInput,
} from '@tome/core';
import type {
  AiContextBundleResponse,
  CreateAdrRequest,
  CreateEntryRequest,
  CreateGreetingRequest,
  DeleteEntryRequest,
  SaveCardMetaRequest,
  SaveEntryRequest,
  SaveFileRequest,
  StudioBuildOutcome,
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
  buildAiContextBundle,
  createAdrWriteback,
  createAgentsGuideWriteback,
  createEntryWriteback,
  createGreetingWriteback,
  deleteEntryWriteback,
  discoverGovernanceDocs,
  readWorkspaceTextFile,
  saveCardMetaWriteback,
  saveEntryWriteback,
  writeWorkspaceTextFile,
} from './writeback.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WEB_DIST = path.resolve(__dirname, '..', 'web');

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

export async function startStudioServer(
  options: StudioServerOptions,
): Promise<RunningStudioServer> {
  const targetDir = path.resolve(options.targetDir);
  const outDir = path.resolve(options.outDir ?? path.join(targetDir, 'dist'));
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
      adrs: [],
      worldDocs: [],
      otherDocs: [],
    },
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
      const compiled = compileProject(loaded.snapshot);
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

      if (!compiled.hasErrors && compiled.ir) {
        lastValidIr = compiled.ir;
        nextState = {
          revision: myRevision,
          targetDir,
          status: 'valid',
          stale: false,
          buildEnabled: true,
          diagnostics: compiled.diagnostics,
          summary: compiled.summary,
          ir: compiled.ir,
          workspaceFiles: extractWorkspaceFiles(compiled.ir),
          budget: computeBudgetReport(compiled.ir),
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
          budget: previewIr ? computeBudgetReport(previewIr) : [],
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

  // Initial refresh before accepting requests
  await refresh();

  // File watcher excluding generated outputs & VCS/deps
  let watcher: FSWatcher | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  if (options.watch !== false) {
    const absOutNorm = path.resolve(outDir);
    watcher = chokidar.watch(targetDir, {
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
        const rel = path.relative(targetDir, abs).replace(/\\/g, '/');
        if (!rel || rel.startsWith('..')) return false;
        const segments = rel.split('/');
        if (
          segments.includes('.git') ||
          segments.includes('node_modules') ||
          segments.includes('dist')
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
  }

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
          const resWrite = await writeWorkspaceTextFile(targetDir, body.path, body.content);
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
          const resWrite = await saveEntryWriteback(targetDir, state.ir, body);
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

      if (pathname === '/api/probe' && req.method === 'POST') {
        if (!state.ir) {
          sendJson(res, 409, { error: 'No valid workspace IR available for probe' });
          return;
        }
        const body = (await readJsonBody(req)) as Partial<ProbeInput>;
        const probe = probeBotIR(state.ir, {
          messages: Array.isArray(body.messages) ? body.messages : [],
          toggles: body.toggles ?? {},
          variables: body.variables ?? {},
          seed: typeof body.seed === 'number' ? body.seed : 0,
          greetingIndex: body.greetingIndex,
          userName: body.userName,
          charName: body.charName,
        });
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

      if (pathname === '/api/build' && req.method === 'POST') {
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
