import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compileProject,
  explainEntry,
  generateStarterProjectFiles,
  getTokenizer,
  importRisuPackageToFiles,
  parseManifest,
  probeBotIR,
  type Diagnostic,
  type ProbeInput,
  type Provenance,
} from '@tome/core';
import { publishArtifactsAtomically } from './publish.js';
import { runMcpStdioServer } from './mcp.js';
import {
  loadWorkspaceSnapshot,
  OperationalError,
  resolveBuildTimestamp,
} from './workspace.js';

export const TOME_CLI_VERSION = '1.0.0';

export interface CliIo {
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

function formatDiagnosticLine(d: Diagnostic): string {
  const col = d.column !== undefined ? `:${d.column}` : '';
  let line = `${d.file}:${d.line}${col} [${d.severity}] ${d.code}: ${d.message}`;
  if (d.related && d.related.length > 0) {
    const rels = d.related.map((r) => `${r.file}:${r.startLine}`).join(', ');
    line += ` (related: ${rels})`;
  }
  return line;
}

function formatProvenance(prov: Provenance | undefined): string {
  if (!prov) return 'builtin';
  const parts: string[] = [prov.layer];
  if (prov.sourceId) parts.push(`source=${prov.sourceId}`);
  if (prov.ruleIndex !== undefined) parts.push(`rule=#${prov.ruleIndex}`);
  if (prov.span) {
    const loc =
      prov.span.startLine === prov.span.endLine
        ? `${prov.span.file}:${prov.span.startLine}`
        : `${prov.span.file}:${prov.span.startLine}-${prov.span.endLine}`;
    parts.push(`at ${loc}`);
  }
  return parts.join(' ');
}

interface ParsedArgs {
  command: string | undefined;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set([
  '--target',
  '--out',
  '--input',
  '--seed',
  '--port',
  '--host',
  '--tokenizer',
  '--kind',
  '--name',
  '--id',
  '--namespace',
]);
const BOOLEAN_FLAGS = new Set([
  '--json',
  '--help',
  '-h',
  '--version',
  '-v',
  '--charx',
  '--module-charx',
  '--risum',
  '--force',
]);

function parseCliArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (VALUE_FLAGS.has(arg)) {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new OperationalError(`Flag "${arg}" requires a value`);
      }
      flags[arg] = next;
      i++;
      continue;
    }
    if (BOOLEAN_FLAGS.has(arg)) {
      flags[arg] = true;
      continue;
    }
    if (arg.startsWith('-')) {
      throw new OperationalError(`Unknown flag "${arg}"`);
    }
    positionals.push(arg);
  }

  const command = positionals[0];
  return {
    command,
    positionals: positionals.slice(1),
    flags,
  };
}

function printUsage(stdout: (s: string) => void): void {
  stdout(
    [
      `tome ${TOME_CLI_VERSION} — Typed Ontology & Markdown Engine`,
      '',
      'Commands:',
      '  tome init [dir] [--kind card|module] [--name <name>] [--id <id>] [--namespace <ns>] [--force]',
      '  tome import <file.charx|file.module.charx|file.risum|file.json> [--out <dir>] [--id <id>] [--force]',
      '  tome check [--json] [--tokenizer approx|o200k|cl100k] [--target <dir>]',
      '  tome explain <id-or-title> [--target <dir>]',
      '  tome probe (<message> | --input <file>) [--seed <int>] [--tokenizer approx|o200k|cl100k] [--target <dir>]',
      '  tome build [--out <dir>] [--charx] [--module-charx] [--risum] [--target <dir>]',
      '  tome studio [--port <port>] [--host <host>] [--out <dir>] [--target <dir>]',
      '  tome mcp [--target <dir>]',
      '',
    ].join('\n'),
  );
}

export async function runCli(argv: string[], io?: Partial<CliIo>): Promise<number> {
  const cwd = io?.cwd ?? process.cwd();
  const stdout = io?.stdout ?? ((s: string) => process.stdout.write(s));
  const stderr = io?.stderr ?? ((s: string) => process.stderr.write(s));

  try {
    const parsed = parseCliArgs(argv);

    if (parsed.flags['--version'] || parsed.flags['-v']) {
      stdout(`${TOME_CLI_VERSION}\n`);
      return 0;
    }

    if (parsed.flags['--help'] || parsed.flags['-h'] || !parsed.command) {
      printUsage(stdout);
      return parsed.command ? 0 : 2;
    }

    const targetArg = typeof parsed.flags['--target'] === 'string' ? parsed.flags['--target'] : '.';
    const targetDir = path.resolve(cwd, targetArg);

    switch (parsed.command) {
      case 'init': {
        if (parsed.positionals.length > 1) {
          throw new OperationalError(
            `Usage: tome init [dir] [--kind card|module] [--name <name>] [--id <id>]`,
          );
        }
        const destDir = parsed.positionals[0]
          ? path.resolve(cwd, parsed.positionals[0])
          : typeof parsed.flags['--target'] === 'string'
            ? path.resolve(cwd, parsed.flags['--target'])
            : cwd;
        const force = Boolean(parsed.flags['--force']);
        if (!force && existsSync(path.join(destDir, 'bot.yaml'))) {
          throw new OperationalError(
            `"${path.join(destDir, 'bot.yaml')}" already exists. Pass --force to overwrite.`,
          );
        }
        const kindRaw = typeof parsed.flags['--kind'] === 'string' ? parsed.flags['--kind'] : 'card';
        if (kindRaw !== 'card' && kindRaw !== 'module') {
          throw new OperationalError(`Invalid --kind "${kindRaw}": expected "card" or "module"`);
        }
        const idArg =
          typeof parsed.flags['--id'] === 'string'
            ? parsed.flags['--id']
            : path.basename(destDir);
        const nameArg =
          typeof parsed.flags['--name'] === 'string' ? parsed.flags['--name'] : idArg;
        const nsArg =
          typeof parsed.flags['--namespace'] === 'string' ? parsed.flags['--namespace'] : undefined;

        const generated = generateStarterProjectFiles({
          id: idArg,
          name: nameArg,
          kind: kindRaw,
          namespace: nsArg,
        });
        await mkdir(destDir, { recursive: true });
        for (const [rel, content] of Object.entries(generated.textFiles)) {
          const abs = path.join(destDir, rel);
          await mkdir(path.dirname(abs), { recursive: true });
          await writeFile(abs, content, 'utf8');
        }
        stdout(
          `Initialized TOME ${generated.kind} project "${generated.name}" (${generated.id}) in ${destDir}\n`,
        );
        return 0;
      }

      case 'import': {
        if (parsed.positionals.length !== 1) {
          throw new OperationalError(
            `Usage: tome import <file.charx|file.module.charx|file.risum|file.json> [--out <dir>] [--id <id>] [--force]`,
          );
        }
        const srcFile = path.resolve(cwd, parsed.positionals[0]!);
        let rawBuf: Buffer;
        try {
          rawBuf = await readFile(srcFile);
        } catch (err) {
          throw new OperationalError(
            `Cannot read "${srcFile}": ${err instanceof Error ? err.message : String(err)}`,
          );
        }

        const idOverride = typeof parsed.flags['--id'] === 'string' ? parsed.flags['--id'] : undefined;
        const imported = importRisuPackageToFiles({
          filename: path.basename(srcFile),
          bytes: new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength),
          idOverride,
        });

        const destDir =
          typeof parsed.flags['--out'] === 'string'
            ? path.resolve(cwd, parsed.flags['--out'])
            : path.resolve(cwd, imported.id);
        const force = Boolean(parsed.flags['--force']);
        if (!force && existsSync(path.join(destDir, 'bot.yaml'))) {
          throw new OperationalError(
            `"${path.join(destDir, 'bot.yaml')}" already exists. Pass --force to overwrite.`,
          );
        }

        await mkdir(destDir, { recursive: true });
        for (const [rel, content] of Object.entries(imported.textFiles)) {
          const abs = path.join(destDir, rel);
          await mkdir(path.dirname(abs), { recursive: true });
          await writeFile(abs, content, 'utf8');
        }
        for (const [rel, bytes] of Object.entries(imported.binaryFiles)) {
          const abs = path.join(destDir, rel);
          await mkdir(path.dirname(abs), { recursive: true });
          await writeFile(abs, bytes);
        }

        stdout(
          `Imported ${imported.kind} "${imported.name}" (${imported.id}) -> ${destDir}\n` +
            `  folders=${imported.summary.folders}, entries=${imported.summary.entries}, greetings=${imported.summary.greetings}, regex=${imported.summary.regexScripts}, triggers=${imported.summary.triggers}, assets=${imported.summary.assets}\n`,
        );
        return 0;
      }

      case 'check': {
        if (parsed.positionals.length > 0) {
          throw new OperationalError(`Unexpected arguments for "check": ${parsed.positionals.join(' ')}`);
        }
        const loaded = await loadWorkspaceSnapshot(targetDir);
        const tokenizer =
          typeof parsed.flags['--tokenizer'] === 'string'
            ? getTokenizer(parsed.flags['--tokenizer'])
            : undefined;
        const result = compileProject(loaded.snapshot, { tokenizer });

        if (parsed.flags['--json']) {
          stdout(
            `${JSON.stringify({
              diagnostics: result.diagnostics,
              summary: result.summary,
            })}\n`,
          );
        } else {
          for (const d of result.diagnostics) {
            stdout(`${formatDiagnosticLine(d)}\n`);
          }
          stdout(
            `Summary: ${result.summary.error} error(s), ${result.summary.warn} warning(s), ${result.summary.info} info\n`,
          );
        }
        return result.hasErrors ? 1 : 0;
      }

      case 'explain': {
        if (parsed.positionals.length !== 1) {
          throw new OperationalError(`Usage: tome explain <id-or-title> [--target <dir>]`);
        }
        const selector = parsed.positionals[0]!;
        const loaded = await loadWorkspaceSnapshot(targetDir);
        const result = compileProject(loaded.snapshot);

        if (result.hasErrors || !result.ir) {
          for (const d of result.diagnostics) {
            stderr(`${formatDiagnosticLine(d)}\n`);
          }
          return 1;
        }

        const lookup = explainEntry(result.ir, selector);
        if (!lookup.ok) {
          if (lookup.reason === 'ambiguous') {
            stderr(`Ambiguous title "${selector}". Matching entry IDs:\n`);
            for (const c of lookup.candidates) {
              stderr(`  - ${c.id} (${c.file}:${c.line})\n`);
            }
          } else {
            stderr(`Entry "${selector}" not found\n`);
          }
          return 1;
        }

        const e = lookup.entry;
        const lines = [
          `Entry: ${e.id} (matched by ${lookup.matchedBy})`,
          `  uid: ${e.uid}`,
          `  origin: ${e.origin.file}:${e.origin.startLine}-${e.origin.endLine}`,
          `  title: ${JSON.stringify(e.title)} [${formatProvenance(e.provenance.title)}]`,
          `  folderId: ${JSON.stringify(e.folderId)} [${formatProvenance(e.provenance.folderId)}]`,
          `  order: ${e.order} [${formatProvenance(e.provenance.order)}]`,
          `  alwaysActive: ${e.alwaysActive} [${formatProvenance(e.provenance.alwaysActive)}]`,
          `  keys: ${JSON.stringify(e.keys)} [${formatProvenance(e.provenance.keys)}]`,
          `  secondaryKeys: ${JSON.stringify(e.secondaryKeys)} [${formatProvenance(e.provenance.secondaryKeys)}]`,
          `  selective: ${e.selective} [${formatProvenance(e.provenance.selective)}]`,
          `  useRegex: ${e.useRegex} [${formatProvenance(e.provenance.useRegex)}]`,
          `  caseSensitive: ${e.caseSensitive} [${formatProvenance(e.provenance.caseSensitive)}]`,
          `  toggle: ${JSON.stringify(e.toggle ?? null)} [${formatProvenance(e.provenance.toggle)}]`,
          `  links: ${JSON.stringify(e.links)} [${formatProvenance(e.provenance.links)}]`,
        ];
        stdout(`${lines.join('\n')}\n`);
        return 0;
      }

      case 'probe': {
        const hasInputFile = typeof parsed.flags['--input'] === 'string';
        const hasMessageArg = parsed.positionals.length > 0;
        if ((hasInputFile && hasMessageArg) || (!hasInputFile && !hasMessageArg)) {
          throw new OperationalError(
            `Usage: tome probe (<message> | --input <scenario.json>) [--seed <int>] [--target <dir>]`,
          );
        }
        if (parsed.positionals.length > 1) {
          throw new OperationalError(`probe accepts a single message argument or --input <file>`);
        }

        let seed = 0;
        if (typeof parsed.flags['--seed'] === 'string') {
          if (!/^-?\d+$/.test(parsed.flags['--seed'].trim())) {
            throw new OperationalError(`Invalid --seed "${parsed.flags['--seed']}": expected an integer`);
          }
          seed = Number(parsed.flags['--seed'].trim());
        }

        let probeInput: ProbeInput;
        if (hasInputFile) {
          const inputPath = path.resolve(cwd, parsed.flags['--input'] as string);
          let raw: string;
          try {
            raw = await readFile(inputPath, 'utf8');
          } catch (err) {
            throw new OperationalError(
              `Cannot read probe scenario file "${inputPath}": ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          let data: unknown;
          try {
            data = JSON.parse(raw);
          } catch (err) {
            throw new OperationalError(
              `Invalid JSON in probe scenario file "${inputPath}": ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          if (!data || typeof data !== 'object' || !Array.isArray((data as ProbeInput).messages)) {
            throw new OperationalError(
              `Probe scenario file "${inputPath}" must be a JSON object with a "messages" array`,
            );
          }
          const rec = data as ProbeInput;
          probeInput = {
            messages: rec.messages,
            toggles: rec.toggles ?? {},
            variables: rec.variables ?? {},
            greetingIndex: rec.greetingIndex,
            userName: rec.userName,
            charName: rec.charName,
            seed,
          };
        } else {
          probeInput = {
            messages: [{ role: 'user', content: parsed.positionals[0]! }],
            toggles: {},
            variables: {},
            seed,
          };
        }

        const loaded = await loadWorkspaceSnapshot(targetDir);
        const tokenizer =
          typeof parsed.flags['--tokenizer'] === 'string'
            ? getTokenizer(parsed.flags['--tokenizer'])
            : undefined;
        const result = compileProject(loaded.snapshot, { tokenizer });

        if (result.hasErrors || !result.ir) {
          for (const d of result.diagnostics) {
            stderr(`${formatDiagnosticLine(d)}\n`);
          }
          return 1;
        }

        const probeRes = probeBotIR(result.ir, probeInput, tokenizer);
        if (parsed.flags['--json']) {
          stdout(`${JSON.stringify(probeRes)}\n`);
          return 0;
        }

        const approxLabel = probeRes.approximateTokens ? ' (approximate)' : '';
        stdout(
          `Probe matched ${probeRes.matched.length} entry(ies), total ~${probeRes.totalTokens} tokens${approxLabel} [seed=${probeRes.seed}, tokenizer=${probeRes.tokenizerName}]\n`,
        );
        for (const m of probeRes.matched) {
          const flags: string[] = [];
          if (m.emptyEvaluatedBody) flags.push('empty-evaluated-body');
          if (m.unevaluated.length > 0) flags.push(`unevaluated=${m.unevaluated.join(',')}`);
          if (m.unsimulated.length > 0) flags.push(`unsimulated=${m.unsimulated.join(',')}`);
          const suffix = flags.length > 0 ? ` [${flags.join('; ')}]` : '';
          stdout(
            `  - ${m.id} ("${m.title}") order=${m.order} tokens=~${m.estimatedTokens}${approxLabel} reasons=${m.reasons.join(', ')}${suffix}\n`,
          );
        }
        return 0;
      }

      case 'build': {
        if (parsed.positionals.length > 0) {
          throw new OperationalError(`Unexpected arguments for "build": ${parsed.positionals.join(' ')}`);
        }
        const loaded = await loadWorkspaceSnapshot(targetDir);

        // Validate manifest first so manifest errors exit 1 before timestamp lookup
        const preManifest = parseManifest(loaded.snapshot.manifestRaw, 'bot.yaml');
        if (preManifest.hasBlockingError || !preManifest.manifest) {
          const result = compileProject(loaded.snapshot);
          for (const d of result.diagnostics) {
            stderr(`${formatDiagnosticLine(d)}\n`);
          }
          return 1;
        }

        // Run validation before resolving host timestamp or touching outputs
        const preCheck = compileProject(loaded.snapshot);
        if (preCheck.hasErrors) {
          for (const d of preCheck.diagnostics) {
            stderr(`${formatDiagnosticLine(d)}\n`);
          }
          return 1;
        }

        const ts = resolveBuildTimestamp(targetDir, preManifest.manifest.build?.timestamp);
        const compiled = compileProject(loaded.snapshot, {
          timestamp: ts.timestamp,
          timestampWarning: ts.warning,
          includeCharx: Boolean(parsed.flags['--charx']),
          includeModuleCharx: Boolean(parsed.flags['--module-charx']),
          includeRisum: Boolean(parsed.flags['--risum']),
        });

        if (compiled.hasErrors || !compiled.artifacts) {
          for (const d of compiled.diagnostics) {
            stderr(`${formatDiagnosticLine(d)}\n`);
          }
          return 1;
        }

        const outDir =
          typeof parsed.flags['--out'] === 'string'
            ? path.resolve(cwd, parsed.flags['--out'])
            : path.join(targetDir, 'dist');

        const written = await publishArtifactsAtomically(
          outDir,
          compiled.artifacts,
          loaded.inputAbsolutePaths,
        );

        for (const d of compiled.diagnostics) {
          stderr(`${formatDiagnosticLine(d)}\n`);
        }
        stdout(`Build succeeded (${written.length} artifact(s)):\n`);
        for (const w of written) {
          stdout(`  ${w}\n`);
        }
        return 0;
      }

      case 'studio': {
        if (parsed.positionals.length > 0) {
          throw new OperationalError(
            `Unexpected arguments for "studio": ${parsed.positionals.join(' ')}`,
          );
        }
        let port = 4173;
        if (typeof parsed.flags['--port'] === 'string') {
          if (!/^\d+$/.test(parsed.flags['--port'].trim())) {
            throw new OperationalError(
              `Invalid --port "${parsed.flags['--port']}": expected a non-negative integer`,
            );
          }
          port = Number(parsed.flags['--port'].trim());
        }
        const host =
          typeof parsed.flags['--host'] === 'string' ? parsed.flags['--host'] : '0.0.0.0';
        const outDir =
          typeof parsed.flags['--out'] === 'string'
            ? path.resolve(cwd, parsed.flags['--out'])
            : undefined;

        const { startStudioServer } = await import('@tome/studio');
        const srv = await startStudioServer({
          targetDir,
          outDir,
          host,
          port,
        });

        stdout(`TOME Studio running:\n`);
        if (host === '0.0.0.0' || host === '::') {
          stdout(`  Local:   http://127.0.0.1:${srv.port}\n`);
          const ifaces = os.networkInterfaces();
          const seen = new Set<string>();
          for (const entries of Object.values(ifaces)) {
            if (!entries) continue;
            for (const info of entries) {
              if (info.family === 'IPv4' && !info.internal && !seen.has(info.address)) {
                seen.add(info.address);
                stdout(`  Network: http://${info.address}:${srv.port}\n`);
              }
            }
          }
        } else {
          stdout(`  URL:     ${srv.url}\n`);
        }
        stdout(`  Target:  ${targetDir}\n`);
        stdout(`  Press Ctrl+C to stop.\n`);

        await new Promise<void>((resolve) => {
          const shutdown = () => {
            void srv.close().finally(resolve);
          };
          process.once('SIGINT', shutdown);
          process.once('SIGTERM', shutdown);
        });
        return 0;
      }

      case 'mcp': {
        if (parsed.positionals.length > 0) {
          throw new OperationalError(
            `Unexpected arguments for "mcp": ${parsed.positionals.join(' ')}`,
          );
        }
        await runMcpStdioServer(targetDir, TOME_CLI_VERSION);
        return 0;
      }

      default:
        throw new OperationalError(`Unknown command "${parsed.command}"`);
    }
  } catch (err) {
    if (err instanceof OperationalError) {
      stderr(`Error: ${err.message}\n`);
      return err.exitCode;
    }
    stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
}

export { loadWorkspaceSnapshot, OperationalError, resolveBuildTimestamp } from './workspace.js';
export { publishArtifactsAtomically } from './publish.js';
export { createMcpHandler, runMcpStdioServer } from './mcp.js';
