import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import {
  comparePaths,
  extractManifestInputSpecs,
  normalizeRelPath,
  parseManifest,
  parseTimestampPolicy,
  type WorkspaceSnapshot,
} from '@tome/core';

export class OperationalError extends Error {
  readonly exitCode = 2;
  constructor(message: string) {
    super(message);
    this.name = 'OperationalError';
  }
}

function isPermissionOrHostIoError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  return (
    code === 'EACCES' ||
    code === 'EPERM' ||
    code === 'EIO' ||
    code === 'EISDIR' ||
    code === 'EMFILE' ||
    code === 'ENFILE'
  );
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

export interface LoadedWorkspace {
  targetDir: string;
  snapshot: WorkspaceSnapshot;
  inputAbsolutePaths: Set<string>;
}

export async function loadWorkspaceSnapshot(targetDir: string): Promise<LoadedWorkspace> {
  const absTarget = path.resolve(targetDir);
  const manifestAbs = path.join(absTarget, 'bot.yaml');

  let manifestRaw: string;
  try {
    manifestRaw = await readFile(manifestAbs, 'utf8');
  } catch (err) {
    throw new OperationalError(
      `Cannot read manifest "${manifestAbs}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const inputAbsolutePaths = new Set<string>([manifestAbs]);
  const files: Record<string, string> = {};
  const binaryFiles: Record<string, Uint8Array> = {};
  const resolvedGlobs: Record<string, string[]> = {};
  const missingInputs: NonNullable<WorkspaceSnapshot['missingInputs']> = [];

  const parsed = parseManifest(manifestRaw, 'bot.yaml');
  if (!parsed.hasBlockingError && parsed.manifest) {
    const specs = extractManifestInputSpecs(parsed.manifest, parsed.lineIndex);

    for (const spec of specs) {
      const matchedSet = new Set<string>();

      for (const rawPattern of spec.patterns) {
        const pattern = normalizeRelPath(rawPattern);
        const isGlob = fg.isDynamicPattern(pattern);

        if (!isGlob) {
          const fileAbs = path.resolve(absTarget, pattern);
          try {
            const st = await stat(fileAbs);
            if (st.isFile()) {
              matchedSet.add(pattern);
            }
          } catch (err) {
            if (isPermissionOrHostIoError(err)) {
              throw new OperationalError(
                `Host I/O error accessing "${fileAbs}": ${err instanceof Error ? err.message : String(err)}`,
              );
            }
            if (!isNotFoundError(err)) {
              throw new OperationalError(
                `Host I/O error accessing "${fileAbs}": ${err instanceof Error ? err.message : String(err)}`,
              );
            }
          }
        } else {
          try {
            const found = await fg(pattern, {
              cwd: absTarget,
              dot: true,
              onlyFiles: true,
              unique: true,
              suppressErrors: false,
            });
            for (const f of found) {
              matchedSet.add(normalizeRelPath(f));
            }
          } catch (err) {
            if (isPermissionOrHostIoError(err)) {
              throw new OperationalError(
                `Host I/O error scanning "${pattern}" in "${absTarget}": ${err instanceof Error ? err.message : String(err)}`,
              );
            }
            if (!isNotFoundError(err)) {
              throw new OperationalError(
                `Host I/O error scanning "${pattern}": ${err instanceof Error ? err.message : String(err)}`,
              );
            }
          }
        }
      }

      const sorted = [...matchedSet].sort((a, b) => comparePaths(a, b, spec.sort));
      resolvedGlobs[spec.id] = sorted;

      if (sorted.length === 0) {
        missingInputs.push({
          specId: spec.id,
          patterns: spec.patterns,
          manifestSpan: spec.manifestSpan,
          fieldPath: spec.fieldPath,
        });
        continue;
      }

      for (const rel of sorted) {
        const absFile = path.resolve(absTarget, rel);
        if (spec.binary) {
          if (rel in binaryFiles) continue;
          try {
            const buf = await readFile(absFile);
            binaryFiles[rel] = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
            inputAbsolutePaths.add(absFile);
          } catch (err) {
            throw new OperationalError(
              `Host I/O error reading "${absFile}": ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          continue;
        }
        if (rel in files) continue;
        try {
          files[rel] = await readFile(absFile, 'utf8');
          inputAbsolutePaths.add(absFile);
        } catch (err) {
          throw new OperationalError(
            `Host I/O error reading "${absFile}": ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
  }

  return {
    targetDir: absTarget,
    snapshot: {
      manifestPath: 'bot.yaml',
      manifestRaw,
      files,
      binaryFiles,
      resolvedGlobs,
      missingInputs,
    },
    inputAbsolutePaths,
  };
}

export function resolveBuildTimestamp(
  targetDir: string,
  timestampRaw: string | undefined,
): { timestamp: number; warning?: string } {
  const parsed = parseTimestampPolicy(timestampRaw);
  if (!parsed.policy) {
    throw new OperationalError(parsed.error ?? 'Invalid build.timestamp');
  }

  switch (parsed.policy.kind) {
    case 'fixed':
      return { timestamp: parsed.policy.unix };
    case 'now':
      return {
        timestamp: Math.floor(Date.now() / 1000),
        warning:
          'build.timestamp is set to "now"; outputs are non-deterministic across builds',
      };
    case 'epoch': {
      const envVal = process.env.SOURCE_DATE_EPOCH;
      if (!envVal || !/^\d+$/.test(envVal.trim())) {
        throw new OperationalError(
          `build.timestamp is "epoch" but SOURCE_DATE_EPOCH is missing or invalid. Set SOURCE_DATE_EPOCH or use build.timestamp: fixed:<unix>.`,
        );
      }
      return { timestamp: Number(envVal.trim()) };
    }
    case 'git': {
      try {
        const out = execFileSync('git', ['log', '-1', '--format=%ct'], {
          cwd: targetDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }).trim();
        if (!/^\d+$/.test(out)) {
          throw new Error(`Unexpected git timestamp output "${out}"`);
        }
        return { timestamp: Number(out) };
      } catch (err) {
        throw new OperationalError(
          `Cannot resolve git HEAD committer timestamp in "${targetDir}" (${err instanceof Error ? err.message : String(err)}). Hint: set build.timestamp to "fixed:<unix>" or "epoch" (with SOURCE_DATE_EPOCH).`,
        );
      }
    }
  }
}
