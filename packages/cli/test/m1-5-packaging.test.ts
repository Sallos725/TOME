import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { decodeRisum, inspectCharx } from '@tome/core';
import { runCli } from '../src/index.js';

const tempDirs: string[] = [];
async function makeTempDir(prefix = 'tome-m15-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const FAKE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3]);
const FAKE_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 4, 5, 6, 7,
]);

describe('M1.5 CLI packaging (--charx, kind: module .module.charx, --risum)', () => {
  it('builds a .charx package via --charx flag on a kind: card project', async () => {
    const root = await makeTempDir();
    const outDir = path.join(root, 'dist');
    await mkdir(path.join(root, 'assets'), { recursive: true });
    await writeFile(path.join(root, 'assets/icon.png'), FAKE_PNG);
    await writeFile(path.join(root, 'assets/smile.webp'), FAKE_WEBP);
    await writeFile(
      path.join(root, 'bot.yaml'),
      `schemaVersion: 1
kind: card
id: aurora
card:
  name: Aurora
  description: Starlight guide
assets:
  icon: assets/icon.png
  files: assets/*.webp
build:
  timestamp: fixed:1700000000
`,
    );

    let out = '';
    let err = '';
    const code = await runCli(['build', '--charx', '--target', root, '--out', outDir], {
      stdout: (s) => (out += s),
      stderr: (s) => (err += s),
    });

    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('aurora.charx');

    const rawCharx = await readFile(path.join(outDir, 'aurora.charx'));
    const inspected = inspectCharx(new Uint8Array(rawCharx));
    expect((inspected.card.data as Record<string, unknown>).name).toBe('Aurora');
    expect(inspected.assetEntries).toContain('assets/icon/image/main.png');
    expect(inspected.assetEntries).toContain('assets/other/image/smile.webp');
  });

  it('builds .module.charx by default and legacy .risum with --risum on kind: module', async () => {
    const root = await makeTempDir();
    const outDir = path.join(root, 'dist');
    await mkdir(path.join(root, 'assets'), { recursive: true });
    await writeFile(path.join(root, 'assets/badge.webp'), FAKE_WEBP);
    await writeFile(
      path.join(root, 'bot.yaml'),
      `schemaVersion: 1
kind: module
id: ui-pack
module:
  name: UI Pack
  description: Shared UI status module
  namespace: ui_pack
  hideIcon: true
assets:
  files: assets/*.webp
build:
  timestamp: fixed:1700000000
`,
    );

    let out = '';
    let err = '';
    const code = await runCli(['build', '--risum', '--target', root, '--out', outDir], {
      stdout: (s) => (out += s),
      stderr: (s) => (err += s),
    });

    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('ui-pack.module.charx');
    expect(out).toContain('ui-pack.risum');

    const modCharx = await readFile(path.join(outDir, 'ui-pack.module.charx'));
    const inspected = inspectCharx(new Uint8Array(modCharx));
    const data = inspected.card.data as Record<string, unknown>;
    const ext = data.extensions as Record<string, unknown>;
    const risuai = ext.risuai as Record<string, unknown>;
    expect(data.name).toBe('UI Pack');
    expect(ext.moduleNoneImage).toBe(true);
    expect(risuai.moduleNamespace).toBe('ui_pack');
    expect(risuai.hideChatIcon).toBe(true);

    const risumBuf = await readFile(path.join(outDir, 'ui-pack.risum'));
    const decoded = decodeRisum(new Uint8Array(risumBuf));
    expect(decoded.module.name).toBe('UI Pack');
    expect(decoded.assets).toHaveLength(1);
    expect(decoded.assets[0]).toEqual(new Uint8Array(FAKE_WEBP));
  });
});
