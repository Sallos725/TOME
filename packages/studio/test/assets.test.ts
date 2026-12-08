import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  startStudioServer,
  type RunningStudioServer,
  type StudioAssetsListResponse,
} from '../src/server/index.js';

const tempDirs: string[] = [];
const runningServers: RunningStudioServer[] = [];
const origConfigDir = process.env.TOME_CONFIG_DIR;

// Minimal valid 1x1 PNG header bytes
const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x02, 0xff]);
const WEBP_SAMPLE = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

async function makeTempDir(prefix = 'tome-assets-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (origConfigDir === undefined) delete process.env.TOME_CONFIG_DIR;
  else process.env.TOME_CONFIG_DIR = origConfigDir;

  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Studio Git-native Asset Gallery & Manager APIs (ADR-0015)', () => {
  it('uploads, lists, streams, sets icon, replaces, renames, and deletes assets while preserving bot.yaml comments', async () => {
    const cfgDir = await makeTempDir('tome-cfg-');
    process.env.TOME_CONFIG_DIR = cfgDir;

    const repo = await makeTempDir('tome-asset-repo-');
    await mkdir(path.join(repo, 'lore'), { recursive: true });
    await writeFile(
      path.join(repo, 'bot.yaml'),
      `# Important user comment in bot.yaml
schemaVersion: 1
kind: card
id: asset-bot
card:
  name: AssetBot
sources:
  - id: lore
    files: lore/*.md
    format: frontmatter
build:
  timestamp: "fixed:1735689600"
`,
      'utf8',
    );
    await writeFile(
      path.join(repo, 'lore/01.md'),
      `---\nid: scene\nname: Scene\nkeys: [scene]\n---\nLook at {{img::smile}} here.\n`,
      'utf8',
    );

    const srv = await startStudioServer({ targetDir: repo, port: 0, watch: false });
    runningServers.push(srv);

    // 1. Initial list is empty
    const initList = (await (await fetch(`${srv.url}/api/assets`)).json()) as StudioAssetsListResponse;
    expect(initList.assets).toHaveLength(0);
    expect(initList.iconPath).toBeNull();

    // 2. Upload portrait asset -> auto-adds assets.files: assets/**/* in bot.yaml
    const up1 = await fetch(
      `${srv.url}/api/assets/upload?filename=${encodeURIComponent('smile.webp')}&subdir=portraits`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: WEBP_SAMPLE,
      },
    );
    expect(up1.status).toBe(200);
    const up1Json = (await up1.json()) as {
      ok: boolean;
      relPath: string;
      assets: StudioAssetsListResponse;
    };
    expect(up1Json.ok).toBe(true);
    expect(up1Json.relPath).toBe('assets/portraits/smile.webp');
    expect(up1Json.assets.assets).toHaveLength(1);
    expect(up1Json.assets.assets[0]!.trackedByManifest).toBe(true);
    expect(up1Json.assets.assets[0]!.refCount).toBeGreaterThan(0);

    // Verify comment preservation in bot.yaml
    const yamlAfterUpload = await readFile(path.join(repo, 'bot.yaml'), 'utf8');
    expect(yamlAfterUpload).toContain('# Important user comment in bot.yaml');
    expect(yamlAfterUpload).toContain('assets/**/*');

    // 3. Upload main icon with setAsIcon=1
    const upIcon = await fetch(
      `${srv.url}/api/assets/upload?filename=${encodeURIComponent('hero.png')}&subdir=icon&setAsIcon=1`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: PNG_A,
      },
    );
    expect(upIcon.status).toBe(200);
    const upIconJson = (await upIcon.json()) as {
      ok: boolean;
      relPath: string;
      assets: StudioAssetsListResponse;
    };
    expect(upIconJson.relPath).toBe('assets/icon/hero.png');
    expect(upIconJson.assets.iconPath).toBe('assets/icon/hero.png');
    expect(upIconJson.assets.assets[0]!.isIcon).toBe(true);

    // 4. Stream raw bytes & verify MIME type
    const fileRes = await fetch(
      `${srv.url}/api/assets/file?path=${encodeURIComponent('assets/icon/hero.png')}`,
    );
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get('content-type')).toBe('image/png');
    const streamed = new Uint8Array(await fileRes.arrayBuffer());
    expect(streamed).toEqual(PNG_A);

    // 5. Replace file in-place
    const repRes = await fetch(
      `${srv.url}/api/assets/upload?replacePath=${encodeURIComponent('assets/icon/hero.png')}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: PNG_B,
      },
    );
    expect(repRes.status).toBe(200);
    const streamedReplaced = new Uint8Array(
      await (
        await fetch(`${srv.url}/api/assets/file?path=${encodeURIComponent('assets/icon/hero.png')}`)
      ).arrayBuffer(),
    );
    expect(streamedReplaced).toEqual(PNG_B);

    // 6. Rename icon asset -> bot.yaml icon path updates automatically
    const renRes = await fetch(`${srv.url}/api/assets/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromPath: 'assets/icon/hero.png',
        newFilename: 'main-portrait.png',
      }),
    });
    expect(renRes.status).toBe(200);
    const renJson = (await renRes.json()) as {
      ok: boolean;
      toPath: string;
      assets: StudioAssetsListResponse;
    };
    expect(renJson.toPath).toBe('assets/icon/main-portrait.png');
    expect(renJson.assets.iconPath).toBe('assets/icon/main-portrait.png');

    // 7. Set another image as icon
    const setIconRes = await fetch(`${srv.url}/api/assets/set-icon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'assets/portraits/smile.webp' }),
    });
    expect(setIconRes.status).toBe(200);
    const setIconJson = (await setIconRes.json()) as {
      ok: boolean;
      iconPath: string;
      assets: StudioAssetsListResponse;
    };
    expect(setIconJson.iconPath).toBe('assets/portraits/smile.webp');

    // 8. Delete both assets -> clears iconPath cleanly
    const delRes = await fetch(`${srv.url}/api/assets/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paths: ['assets/icon/main-portrait.png', 'assets/portraits/smile.webp'],
      }),
    });
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as {
      ok: boolean;
      deleted: string[];
      assets: StudioAssetsListResponse;
      state: { status: string };
    };
    expect(delJson.deleted).toHaveLength(2);
    expect(delJson.assets.assets).toHaveLength(0);
    expect(delJson.assets.iconPath).toBeNull();
    expect(delJson.state.status).toBe('valid');
  });

  it('blocks reading, overwriting, renaming, or deleting non-asset files and path traversal', async () => {
    const cfgDir = await makeTempDir('tome-cfg-');
    process.env.TOME_CONFIG_DIR = cfgDir;

    const repo = await makeTempDir('tome-asset-sec-');
    await writeFile(
      path.join(repo, 'bot.yaml'),
      `schemaVersion: 1\nkind: card\nid: sec-bot\ncard: { name: SecBot }\nsources: []\nbuild: { timestamp: "fixed:1735689600" }\n`,
      'utf8',
    );

    const srv = await startStudioServer({ targetDir: repo, port: 0, watch: false });
    runningServers.push(srv);

    // Block reading bot.yaml via /api/assets/file
    const readNonAsset = await fetch(`${srv.url}/api/assets/file?path=bot.yaml`);
    expect(readNonAsset.status).toBe(403);

    // Block path traversal via /api/assets/file
    const readTraversal = await fetch(`${srv.url}/api/assets/file?path=../etc/passwd`);
    expect(readTraversal.status).toBe(400);

    // Block overwriting bot.yaml via replacePath
    const overwriteNonAsset = await fetch(`${srv.url}/api/assets/upload?replacePath=bot.yaml`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: PNG_A,
    });
    expect(overwriteNonAsset.status).toBe(400);

    // Block renaming bot.yaml
    const renameNonAsset = await fetch(`${srv.url}/api/assets/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromPath: 'bot.yaml', newFilename: 'hacked.yaml' }),
    });
    expect(renameNonAsset.status).toBe(400);

    // Block deleting bot.yaml
    const deleteNonAsset = await fetch(`${srv.url}/api/assets/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: ['bot.yaml'] }),
    });
    expect(deleteNonAsset.status).toBe(400);
  });
});
