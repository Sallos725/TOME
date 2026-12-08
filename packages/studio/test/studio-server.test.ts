import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { inspectCharx } from '@tome/core';
import {
  startStudioServer,
  type RunningStudioServer,
  type StudioWorkspaceState,
  type StudioWsMessage,
} from '../src/server/index.js';

const tempDirs: string[] = [];
const runningServers: RunningStudioServer[] = [];
const origConfigDir = process.env.TOME_CONFIG_DIR;

async function makeTempDir(prefix = 'tome-studio-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
  }
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 3000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

beforeEach(async () => {
  process.env.TOME_CONFIG_DIR = await makeTempDir('tome-cfg-');
});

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

describe('M2 Studio server & refresh contract', () => {
  it('watches rename, invalid manifest (stale preview + disabled build), repair, and manual build', async () => {
    const root = await makeTempDir();
    const validManifest = `schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor
  style:
    files: [style.css]
folders:
  - id: places
    name: Places
sources:
  - id: sites
    files: lore/*.md
    format: frontmatter
    folder: places
    defaults: { order: 600 }
scripts:
  - files: scripts.yaml
build:
  timestamp: fixed:0
`;
    await writeTree(root, {
      'bot.yaml': validManifest,
      'style.css': `.hud { color: #93c5fd; }`,
      'scripts.yaml': `- comment: HUD render
  type: editdisplay
  in: "\\\\[HUD:([^\\\\]]+)\\\\]"
  out: '<div class="hud">$1</div>'
  flag: "g"
  ableFlag: true
`,
      'lore/01-beacon.md': `---\nid: beacon\nname: Beacon\nkeys: [beacon]\norder: 720\n---\nLight turns.\n`,
      'lore/02-quay.md': `---\nid: quay\nname: Quay\nkeys: [quay]\n---\nFerry docks.\n`,
    });

    const srv = await startStudioServer({
      targetDir: root,
      port: 0,
      debounceMs: 40,
    });
    runningServers.push(srv);

    // Connect WebSocket and verify initial snapshot
    const received: StudioWorkspaceState[] = [];
    const ws = new WebSocket(srv.wsUrl);
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as StudioWsMessage;
      if (msg.type === 'state') received.push(msg.payload);
    });
    await waitForCondition(() => received.length >= 1);
    expect(received[0]!.status).toBe('valid');
    expect(received[0]!.stale).toBe(false);
    expect(received[0]!.buildEnabled).toBe(true);
    expect(received[0]!.ir?.lorebook.entries.map((e) => e.id)).toEqual(['beacon', 'quay']);

    // 1. Rename a source file -> glob membership & entry order updates
    const revBeforeRename = srv.getState().revision;
    await rename(
      path.join(root, 'lore/01-beacon.md'),
      path.join(root, 'lore/03-beacon.md'),
    );
    await waitForCondition(() => srv.getState().revision > revBeforeRename);
    expect(srv.getState().ir?.lorebook.entries.map((e) => e.id)).toEqual(['quay', 'beacon']);

    // 2. Introduce manifest error -> stale preview preserved, build disabled
    const revBeforeError = srv.getState().revision;
    await writeFile(path.join(root, 'bot.yaml'), 'schemaVersion: 1\nkind: card\nid: harbor\nunknownKey: bad\ncard: { name: Harbor }\n', 'utf8');
    await waitForCondition(() => srv.getState().revision > revBeforeError && srv.getState().status === 'invalid');
    expect(srv.getState().stale).toBe(true);
    expect(srv.getState().buildEnabled).toBe(false);
    expect(srv.getState().ir).not.toBeNull(); // retained previous preview
    expect(srv.getState().diagnostics.some((d) => d.code === 'MAN-001')).toBe(true);

    // Build must be rejected while invalid
    const badBuildRes = await fetch(`${srv.url}/api/build`, { method: 'POST' });
    expect(badBuildRes.status).toBe(400);

    // 3. Repair manifest -> stale clears, build re-enabled
    const revBeforeRepair = srv.getState().revision;
    await writeFile(path.join(root, 'bot.yaml'), validManifest, 'utf8');
    await waitForCondition(() => srv.getState().revision > revBeforeRepair && srv.getState().status === 'valid');
    expect(srv.getState().stale).toBe(false);
    expect(srv.getState().buildEnabled).toBe(true);

    // 4. Probe & Preview APIs
    const probeResp = await fetch(`${srv.url}/api/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'beacon' }], seed: 7 }),
    });
    expect(probeResp.status).toBe(200);
    const probeJson = (await probeResp.json()) as { probe: { matched: Array<{ id: string }> } };
    expect(probeJson.probe.matched.map((m) => m.id)).toEqual(['beacon']);

    const previewResp = await fetch(`${srv.url}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '[HUD:Ready]', mode: 'editdisplay' }),
    });
    expect(previewResp.status).toBe(200);
    const previewJson = (await previewResp.json()) as {
      html: { scopedCss: string; sanitizedHtml: string };
    };
    expect(previewJson.html.scopedCss).toContain('.chattext .x-risu-hud');
    expect(previewJson.html.sanitizedHtml).toContain('class="x-risu-hud"');

    // 5. Manual build writes only generated artifacts and does not trigger an error loop
    const buildResp = await fetch(`${srv.url}/api/build`, { method: 'POST' });
    expect(buildResp.status).toBe(200);
    const builtCard = JSON.parse(await readFile(path.join(root, 'dist', 'harbor.json'), 'utf8'));
    expect(builtCard.data.name).toBe('Harbor');

    // 6. Serves built React SPA HTML at /
    const htmlResp = await fetch(`${srv.url}/`);
    expect(htmlResp.status).toBe(200);
    const htmlText = await htmlResp.text();
    expect(htmlText).toContain('<div id="root"></div>');

    ws.close();
  });

  it('discards a slow refresh when a newer revision has already been requested', async () => {
    const root = await makeTempDir();
    await writeTree(root, {
      'bot.yaml': `schemaVersion: 1\nkind: card\nid: race\ncard: { name: Race }\nbuild: { timestamp: fixed:0 }\n`,
    });

    let releaseRev2: (() => void) | null = null;
    const srv = await startStudioServer({
      targetDir: root,
      port: 0,
      watch: false,
      beforeCompileHook: async (rev) => {
        if (rev === 2) {
          await new Promise<void>((r) => {
            releaseRev2 = r;
          });
        }
      },
    });
    runningServers.push(srv);
    expect(srv.getState().revision).toBe(1);

    // Start slow refresh #2, then change card name and complete fast refresh #3 first
    const p2 = srv.refresh();
    await waitForCondition(() => releaseRev2 !== null);

    await writeFile(
      path.join(root, 'bot.yaml'),
      `schemaVersion: 1\nkind: card\nid: race\ncard: { name: RaceV3 }\nbuild: { timestamp: fixed:0 }\n`,
      'utf8',
    );
    const s3 = await srv.refresh();
    expect(s3.revision).toBe(3);
    expect(s3.ir?.card.name).toBe('RaceV3');

    // Now let slow refresh #2 finish -> it MUST be discarded!
    releaseRev2!();
    await p2;
    expect(srv.getState().revision).toBe(3);
    expect(srv.getState().ir?.card.name).toBe('RaceV3');
  });

  it('streams .module.charx via GET /api/export?format=auto for kind: module', async () => {
    const root = await makeTempDir('tome-studio-mod-');
    await mkdir(path.join(root, 'assets'), { recursive: true });
    await writeFile(
      path.join(root, 'assets/badge.webp'),
      Buffer.from([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3, 4]),
    );
    await writeTree(root, {
      'bot.yaml': `schemaVersion: 1
kind: module
id: studio-mod
module:
  name: Studio Mod
  description: Exported from Studio
  namespace: studio_mod
assets:
  files: assets/*.webp
build:
  timestamp: fixed:1700000000
`,
    });

    const srv = await startStudioServer({ targetDir: root, port: 0, watch: false });
    runningServers.push(srv);

    // State IR strips binary payload bytes for lightweight WS transport
    expect(srv.getState().ir?.assets).toHaveLength(1);
    expect(srv.getState().ir?.assets[0]?.bytes.length).toBe(0);

    const res = await fetch(`${srv.url}/api/export?format=auto`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('studio-mod.module.charx');
    const bytes = new Uint8Array(await res.arrayBuffer());
    const inspected = inspectCharx(bytes);
    expect((inspected.card.data as Record<string, unknown>).name).toBe('Studio Mod');
    expect(inspected.assetEntries).toEqual(['assets/other/image/badge.webp']);
  });
});
