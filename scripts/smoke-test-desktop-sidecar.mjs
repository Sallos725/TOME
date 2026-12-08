#!/usr/bin/env node
/**
 * Cross-platform smoke test for the bundled TOME Desktop sidecar.
 * Verifies that `tome-node` + `tome-studio.mjs` can:
 *   1) print --version
 *   2) initialize a starter workspace via `tome init`
 *   3) start `studio` with TOME_STUDIO_WEB_DIR and serve both SPA HTML and /api/state
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const tauriRoot = path.join(repoRoot, 'apps', 'desktop', 'src-tauri');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : undefined;
}

const targetTriple =
  getArg('--target-triple') ||
  (process.platform === 'win32'
    ? 'x86_64-pc-windows-msvc'
    : process.platform === 'darwin'
      ? process.arch === 'arm64'
        ? 'aarch64-apple-darwin'
        : 'x86_64-apple-darwin'
      : process.arch === 'arm64'
        ? 'aarch64-unknown-linux-gnu'
        : 'x86_64-unknown-linux-gnu');

const isWin = targetTriple.includes('windows');
const nodeBin = path.join(
  tauriRoot,
  'binaries',
  `tome-node-${targetTriple}${isWin ? '.exe' : ''}`,
);
const serverScript = path.join(tauriRoot, 'resources', 'server', 'tome-studio.mjs');
const webDir = path.join(tauriRoot, 'resources', 'server', 'web');

if (!existsSync(nodeBin)) throw new Error(`Missing sidecar node binary: ${nodeBin}`);
if (!existsSync(serverScript)) throw new Error(`Missing bundled server script: ${serverScript}`);
if (!existsSync(path.join(webDir, 'index.html'))) {
  throw new Error(`Missing bundled web SPA index.html in: ${webDir}`);
}

const ver = execFileSync(nodeBin, [serverScript, '--version'], { encoding: 'utf8' }).trim();
console.log(`Sidecar --version: ${ver}`);

const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'tome-sidecar-smoke-'));
try {
  execFileSync(nodeBin, [serverScript, 'init', tmpDir, '--name', 'Smoke Bot'], {
    stdio: 'inherit',
  });

  const port = await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const p = typeof addr === 'object' && addr ? addr.port : 4199;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });

  const child = spawn(
    nodeBin,
    [serverScript, 'studio', '--host', '127.0.0.1', '--port', String(port), '--target', tmpDir],
    {
      env: { ...process.env, TOME_STUDIO_WEB_DIR: webDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let stderrBuf = '';
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf8');
  });

  try {
    const deadline = Date.now() + 15_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Sidecar exited early (${child.exitCode}):\n${stderrBuf}`);
      }
      try {
        const htmlResp = await fetch(`http://127.0.0.1:${port}/`);
        const stateResp = await fetch(`http://127.0.0.1:${port}/api/state`);
        if (htmlResp.ok && stateResp.ok) {
          const html = await htmlResp.text();
          const state = await stateResp.json();
          if (!html.includes('TOME Studio')) {
            throw new Error('SPA HTML missing TOME Studio title');
          }
          if (state.status !== 'valid') {
            throw new Error(`Expected valid workspace state, got: ${JSON.stringify(state)}`);
          }
          console.log(`Sidecar Studio smoke test passed on 127.0.0.1:${port} (status=${state.status})`);
          ready = true;
          break;
        }
      } catch {
        // retry until ready
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready) {
      throw new Error(`Sidecar Studio did not become ready within 15s:\n${stderrBuf}`);
    }
  } finally {
    child.kill();
  }
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
