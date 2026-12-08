import { readFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import fg from 'fast-glob';
import {
  buildDefaultToggleMap,
  compileProject,
  computeBudgetReport,
  explainEntry,
  parseManifest,
  prepareRisuHtmlPreview,
  probeBotIR,
  simulateRegexScripts,
  type ProbeMessage,
  type RegexSimMode,
} from '@tome/core';
import { publishArtifactsAtomically } from './publish.js';
import { loadWorkspaceSnapshot, resolveBuildTimestamp } from './workspace.js';

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'tome_check',
    description:
      'Validate a TOME RisuAI bot/module workspace (bot.yaml, lorebooks, CBS macros, toggles, regex scripts, SSOT rules) and return structured diagnostics + token budget summary.',
    inputSchema: {
      type: 'object',
      properties: {
        targetDir: {
          type: 'string',
          description: 'Optional workspace directory containing bot.yaml (defaults to server --target)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tome_explain',
    description:
      'Explain a lorebook entry by ID or title, showing final resolved fields, provenance (which rule/layer set each field), source span, and emitted content.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: {
          type: 'string',
          description: 'Lorebook entry ID or exact title',
        },
        targetDir: { type: 'string' },
      },
      required: ['selector'],
      additionalProperties: false,
    },
  },
  {
    name: 'tome_probe',
    description:
      'Simulate lorebook keyword activation, CBS partial evaluation, and token budget for a chat message or message history with optional toggle/variable overrides.',
    inputSchema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          description: 'Single user message to probe (shortcut for messages: [{ role: "user", content }])',
        },
        messages: {
          type: 'array',
          description: 'Optional full chat history array of { role, content }',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string', enum: ['user', 'assistant', 'char', 'system'] },
              content: { type: 'string' },
            },
            required: ['role', 'content'],
          },
        },
        toggles: { type: 'object', additionalProperties: { type: 'string' } },
        variables: { type: 'object', additionalProperties: { type: 'string' } },
        seed: { type: 'number' },
        targetDir: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tome_preview_regex',
    description:
      'Simulate RisuAI customScripts (JS RegExp) and scoped CSS/HTML sanitization against sample text.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Sample model output or input text' },
        mode: {
          type: 'string',
          enum: ['editdisplay', 'editoutput', 'editinput', 'editprocess', 'edittrans'],
          description: 'RisuAI script execution mode (default: editdisplay)',
        },
        toggles: { type: 'object', additionalProperties: { type: 'string' } },
        variables: { type: 'object', additionalProperties: { type: 'string' } },
        targetDir: { type: 'string' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'tome_build',
    description:
      'Validate and atomically compile RisuAI artifacts (.json, lorebook_export.json, regex_export.json, .charx, .module.charx, or legacy .risum) into outDir.',
    inputSchema: {
      type: 'object',
      properties: {
        outDir: { type: 'string', description: 'Output directory (defaults to <targetDir>/dist)' },
        includeCharx: { type: 'boolean', description: 'Also emit CCv3 .charx package' },
        includeModuleCharx: { type: 'boolean', description: 'Also emit .module.charx package' },
        includeRisum: { type: 'boolean', description: 'Also emit legacy .risum binary package' },
        targetDir: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tome_get_context',
    description:
      'Load the bot repository governance & SSOT context bundle (AGENTS.md, skills.md, docs/adr/*.md, world/*.md, and bot structure summary).',
    inputSchema: {
      type: 'object',
      properties: {
        includeAgents: { type: 'boolean' },
        includeSkills: { type: 'boolean' },
        includeAdrs: { type: 'boolean' },
        includeWorld: { type: 'boolean' },
        targetDir: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
];

async function buildMcpContextBundle(
  targetDir: string,
  opts: {
    includeAgents?: boolean;
    includeSkills?: boolean;
    includeAdrs?: boolean;
    includeWorld?: boolean;
  },
): Promise<{ includedFiles: string[]; markdown: string }> {
  const absRoot = path.resolve(targetDir);
  const patterns: string[] = [];
  if (opts.includeAgents !== false) {
    patterns.push('AGENTS.md', 'CLAUDE.md', 'GEMINI.md');
  }
  if (opts.includeSkills !== false) {
    patterns.push('skills.md', 'SKILLS.md', '.agents/skills/*/SKILL.md', 'skills/*/SKILL.md');
  }
  if (opts.includeAdrs !== false) {
    patterns.push('docs/adr/*.md');
  }
  if (opts.includeWorld !== false) {
    patterns.push('world/**/*.md');
  }

  const found =
    patterns.length > 0
      ? (
          await fg(patterns, {
            cwd: absRoot,
            dot: true,
            onlyFiles: true,
            unique: true,
            ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**'],
          })
        ).sort()
      : [];

  const sections: string[] = [];
  const includedFiles: string[] = [];
  let charBudget = 48_000;

  for (const rel of found) {
    if (charBudget <= 0) break;
    try {
      const content = await readFile(path.join(absRoot, rel), 'utf8');
      const snippet = content.length > charBudget ? `${content.slice(0, charBudget)}\n...[truncated]` : content;
      charBudget -= snippet.length;
      includedFiles.push(rel);
      sections.push(`## File: ${rel}\n\n${snippet}`);
    } catch {
      // ignore unreadable doc
    }
  }

  return {
    includedFiles,
    markdown: sections.join('\n\n---\n\n'),
  };
}

export function createMcpHandler(defaultTargetDir: string, serverVersion = '0.1.0') {
  const resolveTarget = (args: Record<string, unknown> | undefined): string => {
    const raw = typeof args?.targetDir === 'string' && args.targetDir.trim()
      ? args.targetDir.trim()
      : defaultTargetDir;
    return path.resolve(raw);
  };

  async function executeTool(
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
    const targetDir = resolveTarget(args);

    try {
      switch (toolName) {
        case 'tome_check': {
          const loaded = await loadWorkspaceSnapshot(targetDir);
          const compiled = compileProject(loaded.snapshot);
          const payload = {
            targetDir,
            ok: !compiled.hasErrors,
            kind: compiled.ir?.manifest.kind ?? null,
            id: compiled.ir?.manifest.id ?? null,
            name: compiled.ir?.card.name ?? null,
            summary: compiled.summary,
            counts: compiled.ir
              ? {
                  folders: compiled.ir.lorebook.folders.length,
                  entries: compiled.ir.lorebook.entries.length,
                  regexScripts: compiled.ir.regex.length,
                  triggers: compiled.ir.triggers.length,
                  assets: compiled.ir.assets.length,
                }
              : null,
            budget: compiled.ir ? computeBudgetReport(compiled.ir) : [],
            diagnostics: compiled.diagnostics,
          };
          return {
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
            isError: compiled.hasErrors,
          };
        }

        case 'tome_explain': {
          const selector = typeof args.selector === 'string' ? args.selector.trim() : '';
          if (!selector) {
            return {
              content: [{ type: 'text', text: JSON.stringify({ error: 'Missing required argument "selector"' }) }],
              isError: true,
            };
          }
          const loaded = await loadWorkspaceSnapshot(targetDir);
          const compiled = compileProject(loaded.snapshot);
          if (!compiled.ir) {
            return {
              content: [{ type: 'text', text: JSON.stringify({ error: 'Manifest/compile error', diagnostics: compiled.diagnostics }, null, 2) }],
              isError: true,
            };
          }
          const explained = explainEntry(compiled.ir, selector);
          return {
            content: [{ type: 'text', text: JSON.stringify(explained, null, 2) }],
            isError: !explained.ok,
          };
        }

        case 'tome_probe': {
          const loaded = await loadWorkspaceSnapshot(targetDir);
          const compiled = compileProject(loaded.snapshot);
          if (!compiled.ir) {
            return {
              content: [{ type: 'text', text: JSON.stringify({ error: 'Manifest/compile error', diagnostics: compiled.diagnostics }, null, 2) }],
              isError: true,
            };
          }
          const messages: ProbeMessage[] = Array.isArray(args.messages)
            ? (args.messages as ProbeMessage[])
            : typeof args.message === 'string'
              ? [{ role: 'user', content: args.message }]
              : [];
          const mergedToggles = {
            ...buildDefaultToggleMap(compiled.ir.toggles),
            ...(args.toggles && typeof args.toggles === 'object'
              ? (args.toggles as Record<string, string>)
              : {}),
          };
          const probe = probeBotIR(compiled.ir, {
            messages,
            toggles: mergedToggles,
            variables:
              args.variables && typeof args.variables === 'object'
                ? (args.variables as Record<string, string>)
                : {},
            seed: typeof args.seed === 'number' ? args.seed : 0,
          });
          return {
            content: [{ type: 'text', text: JSON.stringify(probe, null, 2) }],
          };
        }

        case 'tome_preview_regex': {
          const text = typeof args.text === 'string' ? args.text : '';
          const mode: RegexSimMode =
            args.mode === 'editdisplay' ||
            args.mode === 'editoutput' ||
            args.mode === 'editinput' ||
            args.mode === 'editprocess' ||
            args.mode === 'edittrans'
              ? args.mode
              : 'editdisplay';
          const loaded = await loadWorkspaceSnapshot(targetDir);
          const compiled = compileProject(loaded.snapshot);
          if (!compiled.ir) {
            return {
              content: [{ type: 'text', text: JSON.stringify({ error: 'Manifest/compile error', diagnostics: compiled.diagnostics }, null, 2) }],
              isError: true,
            };
          }
          const mergedToggles = {
            ...buildDefaultToggleMap(compiled.ir.toggles),
            ...(args.toggles && typeof args.toggles === 'object'
              ? (args.toggles as Record<string, string>)
              : {}),
          };
          const regex = simulateRegexScripts(compiled.ir.regex, text, {
            mode,
            toggles: mergedToggles,
            variables:
              args.variables && typeof args.variables === 'object'
                ? (args.variables as Record<string, string>)
                : {},
          });
          const html = prepareRisuHtmlPreview(regex.output, compiled.ir.card.backgroundHTML);
          return {
            content: [{ type: 'text', text: JSON.stringify({ regex, html }, null, 2) }],
          };
        }

        case 'tome_build': {
          const loaded = await loadWorkspaceSnapshot(targetDir);
          const preManifest = parseManifest(loaded.snapshot.manifestRaw, 'bot.yaml');
          if (preManifest.hasBlockingError || !preManifest.manifest) {
            const check = compileProject(loaded.snapshot);
            return {
              content: [{ type: 'text', text: JSON.stringify({ ok: false, diagnostics: check.diagnostics }, null, 2) }],
              isError: true,
            };
          }
          const ts = resolveBuildTimestamp(targetDir, preManifest.manifest.build?.timestamp);
          const compiled = compileProject(loaded.snapshot, {
            timestamp: ts.timestamp,
            timestampWarning: ts.warning,
            includeCharx: Boolean(args.includeCharx),
            includeModuleCharx: Boolean(args.includeModuleCharx),
            includeRisum: Boolean(args.includeRisum),
          });
          if (compiled.hasErrors || !compiled.artifacts) {
            return {
              content: [{ type: 'text', text: JSON.stringify({ ok: false, diagnostics: compiled.diagnostics }, null, 2) }],
              isError: true,
            };
          }
          const outDir =
            typeof args.outDir === 'string' && args.outDir.trim()
              ? path.resolve(targetDir, args.outDir.trim())
              : path.join(targetDir, 'dist');
          const written = await publishArtifactsAtomically(
            outDir,
            compiled.artifacts,
            loaded.inputAbsolutePaths,
          );
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    ok: true,
                    outDir,
                    written,
                    warnings: compiled.diagnostics,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        case 'tome_get_context': {
          const bundle = await buildMcpContextBundle(targetDir, {
            includeAgents: args.includeAgents as boolean | undefined,
            includeSkills: args.includeSkills as boolean | undefined,
            includeAdrs: args.includeAdrs as boolean | undefined,
            includeWorld: args.includeWorld as boolean | undefined,
          });
          return {
            content: [{ type: 'text', text: JSON.stringify({ targetDir, ...bundle }, null, 2) }],
          };
        }

        default:
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: `Unknown tool "${toolName}"` }) }],
            isError: true,
          };
      }
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
            }),
          },
        ],
        isError: true,
      };
    }
  }

  return async function handleMessage(msg: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const hasId = msg.id !== undefined;
    const id = msg.id ?? null;

    // Notifications (no id) require no response per JSON-RPC 2.0
    if (msg.method === 'notifications/initialized' || (!hasId && msg.method.startsWith('notifications/'))) {
      return null;
    }

    if (msg.method === 'initialize') {
      const requestedVersion =
        typeof msg.params?.protocolVersion === 'string'
          ? msg.params.protocolVersion
          : '2025-03-26';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'tome',
            version: serverVersion,
          },
        },
      };
    }

    if (msg.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (msg.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (msg.method === 'tools/call') {
      const name = typeof msg.params?.name === 'string' ? msg.params.name : '';
      const args =
        msg.params?.arguments && typeof msg.params.arguments === 'object'
          ? (msg.params.arguments as Record<string, unknown>)
          : {};
      if (!name) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing required params.name for tools/call' },
        };
      }
      const toolResult = await executeTool(name, args);
      return {
        jsonrpc: '2.0',
        id,
        result: toolResult,
      };
    }

    if (!hasId) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${msg.method}`,
      },
    };
  };
}

export async function runMcpStdioServer(
  defaultTargetDir: string,
  serverVersion = '0.1.0',
): Promise<void> {
  const handle = createMcpHandler(defaultTargetDir, serverVersion);
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  await new Promise<void>((resolve) => {
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      void (async () => {
        try {
          const parsed = JSON.parse(trimmed) as JsonRpcRequest;
          const resp = await handle(parsed);
          if (resp) {
            process.stdout.write(`${JSON.stringify(resp)}\n`);
          }
        } catch (err) {
          const errResp: JsonRpcResponse = {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32700,
              message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
            },
          };
          process.stdout.write(`${JSON.stringify(errResp)}\n`);
        }
      })();
    });

    rl.on('close', () => resolve());
  });
}
