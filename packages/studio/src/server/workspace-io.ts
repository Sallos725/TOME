import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import {
  comparePaths,
  extractManifestInputSpecs,
  normalizeRelPath,
  parseManifest,
  parseTimestampPolicy,
  type ArtifactFile,
  type WorkspaceSnapshot,
} from '@tome/core';

export interface LoadedStudioWorkspace {
  targetDir: string;
  snapshot: WorkspaceSnapshot;
  inputAbsolutePaths: Set<string>;
}

export async function readStudioWorkspaceSnapshot(
  targetDir: string,
): Promise<LoadedStudioWorkspace> {
  const absTarget = path.resolve(targetDir);
  const manifestAbs = path.join(absTarget, 'bot.yaml');
  const manifestRaw = await readFile(manifestAbs, 'utf8');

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
        if (!fg.isDynamicPattern(pattern)) {
          const fileAbs = path.resolve(absTarget, pattern);
          try {
            const st = await stat(fileAbs);
            if (st.isFile()) matchedSet.add(pattern);
          } catch (err) {
            const code = (err as { code?: string } | null)?.code;
            if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
          }
        } else {
          const found = await fg(pattern, {
            cwd: absTarget,
            dot: true,
            onlyFiles: true,
            unique: true,
          });
          for (const f of found) {
            matchedSet.add(normalizeRelPath(f));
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
          const buf = await readFile(absFile);
          binaryFiles[rel] = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
          inputAbsolutePaths.add(absFile);
          continue;
        }
        if (rel in files) continue;
        files[rel] = await readFile(absFile, 'utf8');
        inputAbsolutePaths.add(absFile);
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

export function resolveStudioTimestamp(
  targetDir: string,
  timestampRaw: string | undefined,
): { timestamp: number; warning?: string } {
  const parsed = parseTimestampPolicy(timestampRaw);
  if (!parsed.policy) {
    throw new Error(parsed.error ?? 'Invalid build.timestamp');
  }
  switch (parsed.policy.kind) {
    case 'fixed':
      return { timestamp: parsed.policy.unix };
    case 'now':
      return {
        timestamp: Math.floor(Date.now() / 1000),
        warning: 'build.timestamp is set to "now"; outputs are non-deterministic',
      };
    case 'epoch': {
      const envVal = process.env.SOURCE_DATE_EPOCH;
      if (!envVal || !/^\d+$/.test(envVal.trim())) {
        throw new Error('SOURCE_DATE_EPOCH is missing or invalid');
      }
      return { timestamp: Number(envVal.trim()) };
    }
    case 'git': {
      const out = execFileSync('git', ['log', '-1', '--format=%ct'], {
        cwd: targetDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (!/^\d+$/.test(out)) {
        throw new Error(`Unexpected git timestamp "${out}"`);
      }
      return { timestamp: Number(out) };
    }
  }
}

export async function publishStudioArtifacts(
  outDir: string,
  artifacts: ArtifactFile[],
  inputAbsolutePaths: Set<string>,
): Promise<string[]> {
  const absOut = path.resolve(outDir);
  for (const art of artifacts) {
    const destPath = path.resolve(absOut, art.filename);
    if (inputAbsolutePaths.has(destPath)) {
      throw new Error(`Output file "${destPath}" collides with a workspace input file`);
    }
  }

  await mkdir(absOut, { recursive: true });
  const lockPath = path.join(absOut, '.tome-build.lock');
  let lockHandle;
  try {
    lockHandle = await open(lockPath, 'wx');
    await lockHandle.writeFile(`${process.pid}\n`, 'utf8');
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'EEXIST') {
      throw new Error(`Destination directory "${absOut}" is busy (.tome-build.lock exists)`);
    }
    throw err;
  }

  let released = false;
  const releaseSync = () => {
    if (released) return;
    released = true;
    try {
      unlinkSync(lockPath);
    } catch {
      // ignore
    }
  };
  process.once('exit', releaseSync);

  const runToken = `${process.pid}-${randomBytes(4).toString('hex')}`;
  const staged: Array<{ tmpPath: string; destPath: string }> = [];

  try {
    await lockHandle.close();
    for (let i = 0; i < artifacts.length; i++) {
      const art = artifacts[i]!;
      const tmpPath = path.join(absOut, `.tome-tmp-${runToken}-${i}-${art.filename}`);
      const destPath = path.join(absOut, art.filename);
      try {
        if (typeof art.content === 'string') {
          await writeFile(tmpPath, art.content, 'utf8');
        } else {
          await writeFile(tmpPath, art.content);
        }
        staged.push({ tmpPath, destPath });
      } catch (err) {
        for (const s of staged) await unlink(s.tmpPath).catch(() => {});
        await unlink(tmpPath).catch(() => {});
        throw err;
      }
    }

    const replaced: string[] = [];
    for (let i = 0; i < staged.length; i++) {
      const s = staged[i]!;
      try {
        await rename(s.tmpPath, s.destPath);
        replaced.push(s.destPath);
      } catch (err) {
        for (let j = i; j < staged.length; j++) {
          await unlink(staged[j]!.tmpPath).catch(() => {});
        }
        throw new Error(
          `Failed replacing "${s.destPath}" (previously replaced: ${replaced.join(', ') || 'none'}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return replaced;
  } finally {
    process.removeListener('exit', releaseSync);
    if (!released) {
      released = true;
      await unlink(lockPath).catch(() => {});
    }
  }
}
