import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/index.js';

const tempDirs: string[] = [];
async function makeTempDir(prefix = 'tome-m3-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const FAKE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const FAKE_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 5, 6, 7, 8,
]);

describe('M3 tome init and tome import round-trip (ADR-0013)', () => {
  it('scaffolds card and module projects with tome init that pass tome check cleanly', async () => {
    const base = await makeTempDir();
    const cardDir = path.join(base, 'my-card');
    const modDir = path.join(base, 'my-mod');

    let out1 = '';
    expect(
      await runCli(['init', cardDir, '--kind', 'card', '--name', 'Starlight'], {
        stdout: (s) => (out1 += s),
        stderr: () => {},
      }),
    ).toBe(0);
    expect(out1).toContain('Starlight');

    expect(
      await runCli(['check', '--target', cardDir], {
        stdout: () => {},
        stderr: () => {},
      }),
    ).toBe(0);

    let out2 = '';
    expect(
      await runCli(['init', modDir, '--kind', 'module', '--name', 'HUD Module', '--namespace', 'hud_mod'], {
        stdout: (s) => (out2 += s),
        stderr: () => {},
      }),
    ).toBe(0);
    expect(out2).toContain('HUD Module');

    expect(
      await runCli(['check', '--target', modDir], {
        stdout: () => {},
        stderr: () => {},
      }),
    ).toBe(0);
  });

  it('round-trips .charx and .module.charx via build -> tome import -> tome check', async () => {
    const base = await makeTempDir();
    const srcCard = path.join(base, 'src-card');
    const distCard = path.join(base, 'dist-card');
    const importedCard = path.join(base, 'imported-card');

    await mkdir(path.join(srcCard, 'assets'), { recursive: true });
    await writeFile(path.join(srcCard, 'assets/icon.png'), FAKE_PNG);
    await writeFile(path.join(srcCard, 'assets/hero.webp'), FAKE_WEBP);
    await mkdir(path.join(srcCard, 'lore'), { recursive: true });
    await writeFile(
      path.join(srcCard, 'lore/01-hero.md'),
      `---\nid: hero\nname: Hero\nkeys: [hero, 용사]\norder: 400\n---\nA brave hero.\n`,
    );
    await writeFile(
      path.join(srcCard, 'scripts.yaml'),
      `- comment: Tag\n  in: "\\\\[H:(.+?)\\\\]"\n  out: "<b>$1</b>"\n  type: editdisplay\n`,
    );
    await writeFile(
      path.join(srcCard, 'bot.yaml'),
      `schemaVersion: 1
kind: card
id: quest-bot
card:
  name: Quest Bot
  description: An RPG quest card.
folders:
  - id: cast
    name: Cast
sources:
  - id: lore
    files: lore/*.md
    format: frontmatter
    folder: cast
scripts:
  - files: scripts.yaml
assets:
  icon: assets/icon.png
  files: assets/*.webp
build:
  timestamp: fixed:1700000000
`,
    );

    expect(
      await runCli(['build', '--charx', '--target', srcCard, '--out', distCard], {
        stdout: () => {},
        stderr: () => {},
      }),
    ).toBe(0);

    let importOut = '';
    expect(
      await runCli(
        ['import', path.join(distCard, 'quest-bot.charx'), '--out', importedCard, '--id', 'quest-reimported'],
        {
          stdout: (s) => (importOut += s),
          stderr: () => {},
        },
      ),
    ).toBe(0);
    expect(importOut).toContain('entries=1');
    expect(importOut).toContain('regex=1');
    expect(importOut).toContain('assets=2');

    // Imported Git workspace MUST pass tome check cleanly with 0 errors!
    let checkErr = '';
    expect(
      await runCli(['check', '--target', importedCard], {
        stdout: () => {},
        stderr: (s) => (checkErr += s),
      }),
    ).toBe(0);
    expect(checkErr).toBe('');

    // Module round-trip (.module.charx -> tome import -> tome check)
    const srcMod = path.join(base, 'src-mod');
    const distMod = path.join(base, 'dist-mod');
    const importedMod = path.join(base, 'imported-mod');
    expect(
      await runCli(['init', srcMod, '--kind', 'module', '--name', 'Theme Pack', '--namespace', 'theme_pack'], {
        stdout: () => {},
        stderr: () => {},
      }),
    ).toBe(0);
    expect(
      await runCli(['build', '--target', srcMod, '--out', distMod], {
        stdout: () => {},
        stderr: () => {},
      }),
    ).toBe(0);
    let modImportOut = '';
    expect(
      await runCli(['import', path.join(distMod, 'src-mod.module.charx'), '--out', importedMod], {
        stdout: (s) => (modImportOut += s),
        stderr: () => {},
      }),
    ).toBe(0);
    expect(modImportOut).toContain('Imported module "Theme Pack"');
    expect(
      await runCli(['check', '--target', importedMod], {
        stdout: () => {},
        stderr: () => {},
      }),
    ).toBe(0);
  });
});
