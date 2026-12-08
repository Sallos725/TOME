import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startStudioServer, type RunningStudioServer } from '../src/server/index.js';

const tempDirs: string[] = [];
const runningServers: RunningStudioServer[] = [];
const origConfigDir = process.env.TOME_CONFIG_DIR;

async function makeTempDir(prefix = 'tome-gw-'): Promise<string> {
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

describe('Git service and multi-project workspace hot-switching (ADR-0009)', () => {
  it('inspects git status/diff, commits selected files atomically, and reads commit log + per-commit diff', async () => {
    const cfgDir = await makeTempDir('tome-cfg-');
    process.env.TOME_CONFIG_DIR = cfgDir;

    const repo = await makeTempDir('tome-gitrepo-');
    await mkdir(path.join(repo, 'lore'), { recursive: true });
    await writeFile(
      path.join(repo, 'bot.yaml'),
      `schemaVersion: 1\nkind: card\nid: gbot\ncard: { name: GitBot }\nsources:\n  - id: s1\n    files: lore/*.md\n    format: frontmatter\nbuild: { timestamp: git }\n`,
      'utf8',
    );
    await writeFile(
      path.join(repo, 'lore/01.md'),
      `---\nid: one\nname: One\nkeys: [one]\n---\nInitial line.\n`,
      'utf8',
    );

    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Tester',
      GIT_AUTHOR_EMAIL: 'tester@example.com',
      GIT_COMMITTER_NAME: 'Tester',
      GIT_COMMITTER_EMAIL: 'tester@example.com',
    };
    execFileSync('git', ['init'], { cwd: repo, env: gitEnv });
    execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'tester@example.com'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo, env: gitEnv });
    execFileSync('git', ['commit', '-m', 'init bot'], { cwd: repo, env: gitEnv });

    const srv = await startStudioServer({ targetDir: repo, port: 0, watch: false });
    runningServers.push(srv);

    // Modify 01.md -> appears in git status with highlighted diff
    await writeFile(
      path.join(repo, 'lore/01.md'),
      `---\nid: one\nname: One\nkeys: [one]\n---\nUpdated line.\n`,
      'utf8',
    );

    const stRes = await fetch(`${srv.url}/api/git/status`);
    const st = (await stRes.json()) as {
      isGitRepo: boolean;
      clean: boolean;
      changedFiles: Array<{ path: string; diff: { addedCount: number; removedCount: number } }>;
    };
    expect(st.isGitRepo).toBe(true);
    expect(st.clean).toBe(false);
    expect(st.changedFiles[0]!.path).toBe('lore/01.md');
    expect(st.changedFiles[0]!.diff.addedCount).toBe(1);
    expect(st.changedFiles[0]!.diff.removedCount).toBe(1);

    // Atomic commit via API
    const cmRes = await fetch(`${srv.url}/api/git/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: ['lore/01.md'], message: 'feat: update lore 01' }),
    });
    expect(cmRes.status).toBe(200);
    const cmData = (await cmRes.json()) as { commit: { hash: string }; status: { clean: boolean } };
    expect(cmData.status.clean).toBe(true);

    // Log & commit detail diff
    const logRes = await fetch(`${srv.url}/api/git/log`);
    const logData = (await logRes.json()) as { commits: Array<{ hash: string; subject: string }> };
    expect(logData.commits).toHaveLength(2);
    expect(logData.commits[0]!.subject).toBe('feat: update lore 01');

    const detailRes = await fetch(`${srv.url}/api/git/commit?hash=${cmData.commit.hash}`);
    const detail = (await detailRes.json()) as {
      subject: string;
      files: Array<{ path: string; diff: { addedCount: number } }>;
    };
    expect(detail.subject).toBe('feat: update lore 01');
    expect(detail.files[0]!.path).toBe('lore/01.md');
    expect(detail.files[0]!.diff.addedCount).toBe(1);
  });

  it('initializes a new starter bot workspace and hot-switches between projects', async () => {
    const cfgDir = await makeTempDir('tome-cfg2-');
    process.env.TOME_CONFIG_DIR = cfgDir;

    const projA = await makeTempDir('tome-proj-a-');
    await writeFile(
      path.join(projA, 'bot.yaml'),
      `schemaVersion: 1\nkind: card\nid: proj-a\ncard: { name: Project A }\nbuild: { timestamp: fixed:0 }\n`,
      'utf8',
    );
    const projBParent = await makeTempDir('tome-proj-b-parent-');
    const projB = path.join(projBParent, 'new-bot');

    const srv = await startStudioServer({ targetDir: projA, port: 0, watch: false });
    runningServers.push(srv);
    expect(srv.getState().ir?.card.name).toBe('Project A');

    // Init Project B and automatically switch to it
    const initRes = await fetch(`${srv.url}/api/workspaces/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        directory: projB,
        id: 'starlight',
        name: '별빛 도시',
        initGit: false,
      }),
    });
    expect(initRes.status).toBe(200);
    expect(srv.getState().ir?.card.name).toBe('별빛 도시');
    expect(srv.getState().workspaceFiles.docs.agentGuides).toContain('AGENTS.md');
    expect(srv.getState().workspaceFiles.docs.skillDocs).toContain('skills.md');

    // Switch back to Project A
    const swRes = await fetch(`${srv.url}/api/workspaces/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: projA }),
    });
    expect(swRes.status).toBe(200);
    expect(srv.getState().ir?.card.name).toBe('Project A');

    // List workspaces shows both
    const listRes = await fetch(`${srv.url}/api/workspaces`);
    const listData = (await listRes.json()) as { workspaces: Array<{ name: string; isCurrent: boolean }> };
    expect(listData.workspaces.map((w) => w.name)).toContain('Project A');
    expect(listData.workspaces.map((w) => w.name)).toContain('별빛 도시');
  });

  it('audits world/ <-> bot/ references via /api/docs-sync and lists git worktrees', async () => {
    const cfgDir = await makeTempDir('tome-cfg3-');
    process.env.TOME_CONFIG_DIR = cfgDir;
    const repo = await makeTempDir('tome-sync-');
    await mkdir(path.join(repo, 'world'), { recursive: true });
    await mkdir(path.join(repo, 'lore'), { recursive: true });
    await writeFile(path.join(repo, 'world/00_bible.md'), '# World\n오세진은 CTB 팀장이다.\n', 'utf8');
    await writeFile(
      path.join(repo, 'lore/01-sejin.md'),
      `---\nid: sejin\nname: 오세진\nkeys: [오세진]\norder: 500\ntoggle: npc_sejin\n---\nCTB 팀장.\n`,
      'utf8',
    );
    await writeFile(
      path.join(repo, 'lore/02-ghost.md'),
      `---\nid: ghost\nname: 미등장인물\nkeys: [유령]\norder: 500\n---\n세계관 문서에 없는 인물.\n`,
      'utf8',
    );
    await writeFile(path.join(repo, 'toggles.md'), 'npc_sejin=오세진\nunused_opt=미사용\n', 'utf8');
    await writeFile(
      path.join(repo, 'bot.yaml'),
      `schemaVersion: 1
kind: card
id: sync-bot
card:
  name: Sync Bot
  toggles: { file: toggles.md }
sources:
  - id: lore
    files: lore/*.md
    format: frontmatter
build: { timestamp: fixed:0 }
`,
      'utf8',
    );

    const srv = await startStudioServer({ targetDir: repo, port: 0, watch: false });
    runningServers.push(srv);

    const syncRes = await fetch(`${srv.url}/api/docs-sync`);
    expect(syncRes.status).toBe(200);
    const report = (await syncRes.json()) as {
      worldDocCount: number;
      totalEntries: number;
      unmentionedInWorldCount: number;
      unusedToggles: string[];
      rows: Array<{ id: string; worldMentions: Array<{ file: string; count: number }> }>;
    };
    expect(report.worldDocCount).toBe(1);
    expect(report.totalEntries).toBe(2);
    expect(report.unmentionedInWorldCount).toBe(1);
    expect(report.unusedToggles).toEqual(['unused_opt']);
    const sejinRow = report.rows.find((r) => r.id === 'sejin');
    expect(sejinRow?.worldMentions[0]?.count).toBeGreaterThan(0);

    const wtRes = await fetch(`${srv.url}/api/git/worktrees`);
    expect(wtRes.status).toBe(200);
    const wt = (await wtRes.json()) as { isGitRepo: boolean; worktrees: unknown[] };
    expect(wt.isGitRepo).toBe(false);
    expect(wt.worktrees).toEqual([]);
  });

  it('imports a .charx package via POST /api/workspaces/import and hot-switches Studio into it', async () => {
    const tmp = await makeTempDir('tome-studio-import-');
    process.env.TOME_CONFIG_DIR = path.join(tmp, '.tome-config');

    const srcRepo = path.join(tmp, 'src-bot');
    await mkdir(path.join(srcRepo, 'lore'), { recursive: true });
    await writeFile(
      path.join(srcRepo, 'lore/01-hero.md'),
      `---\nid: hero\nname: 아리아\nkeys: [아리아, aria]\norder: 600\n---\n주인공 설정입니다.\n`,
      'utf8',
    );
    await writeFile(
      path.join(srcRepo, 'bot.yaml'),
      `schemaVersion: 1
kind: card
id: aria-card
card:
  name: Aria Card
sources:
  - id: lore
    files: lore/*.md
    format: frontmatter
build: { timestamp: fixed:0 }
`,
      'utf8',
    );

    const srv = await startStudioServer({ targetDir: srcRepo, port: 0, watch: false });
    runningServers.push(srv);

    // Export .charx from source workspace
    const exportRes = await fetch(`${srv.url}/api/export?format=charx`);
    expect(exportRes.status).toBe(200);
    const charxBytes = new Uint8Array(await exportRes.arrayBuffer());
    expect(charxBytes.byteLength).toBeGreaterThan(100);

    // Import the .charx into a fresh destination directory via Studio API
    const destDir = path.join(tmp, 'imported-aria');
    const params = new URLSearchParams({
      filename: 'aria-card.charx',
      directory: destDir,
      initGit: '0',
    });
    const importRes = await fetch(`${srv.url}/api/workspaces/import?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: charxBytes,
    });
    expect(importRes.status).toBe(200);
    const importJson = (await importRes.json()) as {
      ok: boolean;
      imported: { name: string; path: string; kind: string; summary: { entries: number } };
      state: { status: string; targetDir: string; ir: { card: { name: string } } };
    };
    expect(importJson.ok).toBe(true);
    expect(importJson.imported.name).toBe('Aria Card');
    expect(importJson.imported.kind).toBe('card');
    expect(importJson.imported.summary.entries).toBe(1);
    expect(importJson.state.status).toBe('valid');
    expect(importJson.state.ir.card.name).toBe('Aria Card');
    expect(path.resolve(srv.getState().targetDir)).toBe(path.resolve(destDir));
  });
});
