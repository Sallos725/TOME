import { emitProjectArtifacts, getOutputFilenames } from './emitters.js';
import { lintBotIR } from './linter.js';
import { parseManifest } from './manifest.js';
import { buildBotIR } from './resolver.js';
import { defaultApproximateTokenizer } from './tokenizer.js';
import type {
  BotIR,
  CompileOptions,
  CompileResult,
  Diagnostic,
  EntryIR,
  WorkspaceSnapshot,
} from './types.js';
import {
  sortDiagnostics,
  stripInternalDiagnostic,
  summarizeDiagnostics,
} from './utils.js';

export type ExplainResult =
  | { ok: true; entry: EntryIR; matchedBy: 'id' | 'title' }
  | { ok: false; reason: 'not_found' }
  | {
      ok: false;
      reason: 'ambiguous';
      candidates: Array<{ id: string; title: string; file: string; line: number }>;
    };

export function explainEntry(ir: BotIR, selector: string): ExplainResult {
  const byId = ir.lorebook.entries.find((e) => e.id === selector);
  if (byId) {
    return { ok: true, entry: byId, matchedBy: 'id' };
  }

  const byTitle = ir.lorebook.entries.filter((e) => e.title === selector);
  if (byTitle.length === 1) {
    return { ok: true, entry: byTitle[0]!, matchedBy: 'title' };
  }
  if (byTitle.length > 1) {
    return {
      ok: false,
      reason: 'ambiguous',
      candidates: byTitle.map((e) => ({
        id: e.id,
        title: e.title,
        file: e.origin.file,
        line: e.origin.startLine,
      })),
    };
  }
  return { ok: false, reason: 'not_found' };
}

export function compileProject(
  snapshot: WorkspaceSnapshot,
  options: CompileOptions = {},
): CompileResult {
  const manifestRes = parseManifest(snapshot.manifestRaw, snapshot.manifestPath);

  if (manifestRes.hasBlockingError || !manifestRes.manifest) {
    const diagnostics: Diagnostic[] = sortDiagnostics(
      manifestRes.diagnostics.map(stripInternalDiagnostic),
    );
    const summary = summarizeDiagnostics(diagnostics);
    return {
      ir: null,
      diagnostics,
      summary,
      hasErrors: summary.error > 0,
      artifacts: null,
      outputFilenames: null,
    };
  }

  const ir = buildBotIR(manifestRes.manifest, manifestRes.lineIndex, snapshot);
  const tokenizer = options.tokenizer ?? defaultApproximateTokenizer;
  const lintRes = lintBotIR(ir, manifestRes.lineIndex, snapshot, tokenizer);

  const diagnostics = [...lintRes.diagnostics];
  if (options.timestampWarning) {
    diagnostics.push({
      code: 'BLD-001',
      severity: 'warn',
      message: options.timestampWarning,
      file: snapshot.manifestPath,
      line: manifestRes.lineIndex.getSpan(['build', 'timestamp']).startLine,
    });
  }

  const sortedDiags = sortDiagnostics(diagnostics);
  const summary = summarizeDiagnostics(sortedDiags);
  const hasErrors = lintRes.hasBlockingError || summary.error > 0;
  const outputFilenames = getOutputFilenames(ir, options);

  let artifacts = null;
  if (!hasErrors && options.timestamp !== undefined) {
    artifacts = emitProjectArtifacts(ir, options.timestamp, options);
  }

  return {
    ir,
    diagnostics: sortedDiags,
    summary,
    hasErrors,
    artifacts,
    outputFilenames,
  };
}
