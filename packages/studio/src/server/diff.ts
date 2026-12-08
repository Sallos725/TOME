import {
  compileProject,
  normalizeRelPath,
  type Diagnostic,
  type WorkspaceSnapshot,
} from '@tome/core';

export interface DiffLine {
  kind: 'context' | 'added' | 'removed';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface FileDiffSummary {
  path: string;
  isNewFile: boolean;
  addedCount: number;
  removedCount: number;
  lines: DiffLine[];
  /** Truncated hunk lines around changes for compact UI rendering */
  hunkLines: DiffLine[];
}

/**
 * Pure LCS-based line diff producing exact old/new line numbers and +/- statistics.
 * Falls back to prefix/suffix diff on very large files (>1800 lines) to stay instantaneous.
 */
export function computeLineDiff(
  filePath: string,
  beforeText: string | null,
  afterText: string,
  contextRadius = 3,
): FileDiffSummary {
  const isNewFile = beforeText === null;
  const oldLines = beforeText === null || beforeText.length === 0 ? [] : beforeText.split(/\r?\n/);
  const newLines = afterText.length === 0 ? [] : afterText.split(/\r?\n/);

  const rawLines: DiffLine[] = [];

  // Trim shared prefix and suffix first (fast path + shrinks DP table dramatically)
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  for (let i = 0; i < prefix; i++) {
    rawLines.push({
      kind: 'context',
      oldLine: i + 1,
      newLine: i + 1,
      text: oldLines[i]!,
    });
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  if (midOld.length * midNew.length <= 250_000) {
    const m = midOld.length;
    const n = midNew.length;
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      const row = dp[i]!;
      const nextRow = dp[i + 1]!;
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          row[j] = nextRow[j + 1]! + 1;
        } else {
          row[j] = Math.max(nextRow[j]!, row[j + 1]!);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        rawLines.push({
          kind: 'context',
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          text: midOld[i]!,
        });
        i++;
        j++;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        rawLines.push({
          kind: 'removed',
          oldLine: prefix + i + 1,
          newLine: null,
          text: midOld[i]!,
        });
        i++;
      } else {
        rawLines.push({
          kind: 'added',
          oldLine: null,
          newLine: prefix + j + 1,
          text: midNew[j]!,
        });
        j++;
      }
    }
    while (i < m) {
      rawLines.push({
        kind: 'removed',
        oldLine: prefix + i + 1,
        newLine: null,
        text: midOld[i]!,
      });
      i++;
    }
    while (j < n) {
      rawLines.push({
        kind: 'added',
        oldLine: null,
        newLine: prefix + j + 1,
        text: midNew[j]!,
      });
      j++;
    }
  } else {
    // Fast fallback for huge diffs
    for (let i = 0; i < midOld.length; i++) {
      rawLines.push({
        kind: 'removed',
        oldLine: prefix + i + 1,
        newLine: null,
        text: midOld[i]!,
      });
    }
    for (let j = 0; j < midNew.length; j++) {
      rawLines.push({
        kind: 'added',
        oldLine: null,
        newLine: prefix + j + 1,
        text: midNew[j]!,
      });
    }
  }

  for (let s = 0; s < suffix; s++) {
    const oldIdx = oldLines.length - suffix + s;
    const newIdx = newLines.length - suffix + s;
    rawLines.push({
      kind: 'context',
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
      text: oldLines[oldIdx]!,
    });
  }

  let addedCount = 0;
  let removedCount = 0;
  const changedIndices = new Set<number>();
  rawLines.forEach((l, idx) => {
    if (l.kind === 'added') {
      addedCount++;
      changedIndices.add(idx);
    } else if (l.kind === 'removed') {
      removedCount++;
      changedIndices.add(idx);
    }
  });

  // Keep only changed lines + surrounding contextRadius lines for compact hunk view
  const includeFlags = new Array<boolean>(rawLines.length).fill(false);
  for (const cIdx of changedIndices) {
    const start = Math.max(0, cIdx - contextRadius);
    const end = Math.min(rawLines.length - 1, cIdx + contextRadius);
    for (let k = start; k <= end; k++) includeFlags[k] = true;
  }

  const hunkLines: DiffLine[] = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    if (includeFlags[idx]) {
      hunkLines.push(rawLines[idx]!);
    }
  }

  return {
    path: normalizeRelPath(filePath),
    isNewFile,
    addedCount,
    removedCount,
    lines: rawLines,
    hunkLines,
  };
}

export interface DryRunValidationResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  summary: { error: number; warn: number; info: number };
}

/**
 * Runs an in-memory `@tome/core` validation over a synthetic WorkspaceSnapshot
 * with proposed file edits overlaid, BEFORE anything is written to disk (ADR-0008).
 */
export function dryRunProposedEdits(
  baseSnapshot: WorkspaceSnapshot,
  proposedFiles: Array<{ path: string; content: string }>,
): DryRunValidationResult {
  let manifestRaw = baseSnapshot.manifestRaw;
  const files: Record<string, string> = { ...baseSnapshot.files };

  for (const edit of proposedFiles) {
    const norm = normalizeRelPath(edit.path);
    if (norm === normalizeRelPath(baseSnapshot.manifestPath)) {
      manifestRaw = edit.content;
    } else {
      files[norm] = edit.content;
    }
  }

  // Re-evaluate glob resolution in memory if new files were added
  const snapshot: WorkspaceSnapshot = {
    manifestPath: baseSnapshot.manifestPath,
    manifestRaw,
    files,
  };

  const result = compileProject(snapshot);
  return {
    ok: !result.hasErrors,
    diagnostics: result.diagnostics,
    summary: result.summary,
  };
}
