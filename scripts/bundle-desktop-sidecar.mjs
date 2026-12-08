#!/usr/bin/env node
/**
 * Bundles @tome/cli + @tome/studio + @tome/core into a self-contained Node server
 * resource and copies the platform Node runtime sidecar for Tauri v2 desktop builds.
 *
 * Usage:
 *   node scripts/bundle-desktop-sidecar.mjs [--target-triple <rust-triple>] [--node-bin <path>]
 */

import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const tauriRoot = path.join(repoRoot, 'apps', 'desktop', 'src-tauri');
const serverOutDir = path.join(tauriRoot, 'resources', 'server');
const binariesDir = path.join(tauriRoot, 'binaries');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : undefined;
}

function detectTargetTriple() {
  const explicit = getArg('--target-triple') || process.env.TAURI_ENV_TARGET_TRIPLE;
  if (explicit) return explicit;
  try {
    const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
    const m = out.match(/^host:\s*(.+)$/m);
    if (m) return m[1].trim();
  } catch {
    // fallback from process.platform/arch
  }
  if (process.platform === 'win32') return 'x86_64-pc-windows-msvc';
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  return process.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
}

const targetTriple = detectTargetTriple();
const isWin = targetTriple.includes('windows');
const nodeBinSrc = getArg('--node-bin') || process.execPath;

const cliEntry = path.join(repoRoot, 'packages', 'cli', 'dist', 'bin.js');
const webDist = path.join(repoRoot, 'packages', 'studio', 'dist', 'web');

if (!existsSync(cliEntry) || !existsSync(webDist)) {
  throw new Error('Built dist outputs not found. Run `pnpm build` before bundling desktop sidecar.');
}

rmSync(serverOutDir, { recursive: true, force: true });
mkdirSync(serverOutDir, { recursive: true });
mkdirSync(binariesDir, { recursive: true });

// Locate esbuild installed in pnpm workspace (via vite dependency)
const esbuildCandidates = [
  path.join(repoRoot, 'node_modules', '.bin', isWin ? 'esbuild.cmd' : 'esbuild'),
  path.join(repoRoot, 'packages', 'studio', 'node_modules', '.bin', isWin ? 'esbuild.cmd' : 'esbuild'),
];
const esbuildBin = esbuildCandidates.find((p) => existsSync(p));
const outBundle = path.join(serverOutDir, 'tome-studio.mjs');

const esbuildArgs = [
  cliEntry,
  '--bundle',
  '--platform=node',
  '--target=node22',
  '--format=esm',
  `--outfile=${outBundle}`,
];

if (esbuildBin) {
  execFileSync(esbuildBin, esbuildArgs, { stdio: 'inherit', shell: isWin });
} else {
  execFileSync('pnpm', ['dlx', 'esbuild', ...esbuildArgs], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: isWin,
  });
}

// Prepend createRequire shim so bundled CJS dependencies resolve cleanly in ESM
const rawBundle = readFileSync(outBundle, 'utf8').replace(/^#![^\n]*\n/, '');
const esmRequireBanner =
  "import { createRequire as __tomeCreateRequire } from 'node:module';\n" +
  'const require = __tomeCreateRequire(import.meta.url);\n';
writeFileSync(outBundle, esmRequireBanner + rawBundle, 'utf8');

// Copy built Studio SPA assets and bundled RisuAI reference docs beside the bundled server
cpSync(webDist, path.join(serverOutDir, 'web'), { recursive: true });
const skillsSrc = path.join(repoRoot, 'packages', 'studio', 'skills');
if (existsSync(skillsSrc)) {
  cpSync(skillsSrc, path.join(serverOutDir, 'skills'), { recursive: true });
}

// Copy platform Node runtime as Tauri externalBin sidecar
const sidecarDest = path.join(
  binariesDir,
  `tome-node-${targetTriple}${isWin ? '.exe' : ''}`,
);
cpSync(nodeBinSrc, sidecarDest);
if (!isWin) {
  chmodSync(sidecarDest, 0o755);
}

console.log(`Bundled TOME desktop sidecar for ${targetTriple}:`);
console.log(`  Server: ${outBundle}`);
console.log(`  Web:    ${path.join(serverOutDir, 'web')}`);
console.log(`  Node:   ${sidecarDest}`);
