import { randomBytes } from 'node:crypto';
import { mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { unlinkSync } from 'node:fs';
import path from 'node:path';
import type { ArtifactFile } from '@tome/core';
import { OperationalError } from './workspace.js';

export async function publishArtifactsAtomically(
  outDir: string,
  artifacts: ArtifactFile[],
  inputAbsolutePaths: Set<string>,
): Promise<string[]> {
  const absOut = path.resolve(outDir);

  // Check for input/output collisions before touching the destination
  for (const art of artifacts) {
    const destPath = path.resolve(absOut, art.filename);
    if (inputAbsolutePaths.has(destPath)) {
      throw new OperationalError(
        `Output file "${destPath}" collides with a workspace input file`,
      );
    }
  }

  try {
    await mkdir(absOut, { recursive: true });
  } catch (err) {
    throw new OperationalError(
      `Failed to create output directory "${absOut}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // Acquire exclusive destination lockfile
  const lockPath = path.join(absOut, '.tome-build.lock');
  let lockHandle;
  try {
    lockHandle = await open(lockPath, 'wx');
    await lockHandle.writeFile(`${process.pid}\n`, 'utf8');
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'EEXIST') {
      throw new OperationalError(
        `Destination directory "${absOut}" is busy (lockfile "${lockPath}" exists). Retry after the active build completes.`,
      );
    }
    throw new OperationalError(
      `Failed to acquire destination lock "${lockPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let lockReleased = false;
  const releaseLockSync = () => {
    if (lockReleased) return;
    lockReleased = true;
    try {
      unlinkSync(lockPath);
    } catch {
      // Ignore cleanup errors on process exit
    }
  };
  process.once('exit', releaseLockSync);

  const runToken = `${process.pid}-${randomBytes(4).toString('hex')}`;
  const staged: Array<{ tmpPath: string; destPath: string; filename: string }> = [];

  try {
    await lockHandle.close();

    // Stage all artifacts in destination filesystem before renaming any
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
        staged.push({ tmpPath, destPath, filename: art.filename });
      } catch (err) {
        // Staging failed: clean up staged temps, leave previous destination files intact
        for (const s of staged) {
          await unlink(s.tmpPath).catch(() => {});
        }
        await unlink(tmpPath).catch(() => {});
        throw new OperationalError(
          `Failed staging output "${destPath}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Rename sequence: track succeeded replacements so partial rename failure is reported clearly
    const replaced: string[] = [];
    for (let i = 0; i < staged.length; i++) {
      const s = staged[i]!;
      try {
        await rename(s.tmpPath, s.destPath);
        replaced.push(s.destPath);
      } catch (err) {
        // Clean up remaining unrenamed temp files
        for (let j = i; j < staged.length; j++) {
          await unlink(staged[j]!.tmpPath).catch(() => {});
        }
        const replacedSummary =
          replaced.length > 0
            ? ` Previously replaced: ${replaced.join(', ')}.`
            : ' No destination files were replaced.';
        throw new OperationalError(
          `Failed replacing output "${s.destPath}": ${err instanceof Error ? err.message : String(err)}.${replacedSummary} Retry the build to publish a complete set.`,
        );
      }
    }

    return replaced;
  } finally {
    process.removeListener('exit', releaseLockSync);
    if (!lockReleased) {
      lockReleased = true;
      await unlink(lockPath).catch(() => {});
    }
  }
}
