import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  computeLineDiff,
  parseProposedEdits,
  startStudioServer,
  type RunningStudioServer,
} from '../src/server/index.js';

const tempDirs: string[] = [];
const runningServers: RunningStudioServer[] = [];
const origConfigDir = process.env.TOME_CONFIG_DIR;

async function makeTempDir(prefix = 'tome-ai-'): Promise<string> {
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

describe('AI authoring workflow, skills discovery, local credentials, and diff review (ADR-0008)', () => {
  it('parses structured TOME_EDIT blocks and computes line-by-line +/- diffs', () => {
    const reply = `설명을 수정했습니다.
<<<TOME_EDIT path="lore/01.md">>>
line 1
line 2 edited
line 3
line 4 added
<<<END_TOME_EDIT>>>`;

    const edits = parseProposedEdits(reply);
    expect(edits).toHaveLength(1);
    expect(edits[0]!.path).toBe('lore/01.md');

    const diff = computeLineDiff('lore/01.md', 'line 1\nline 2\nline 3', edits[0]!.content);
    expect(diff.addedCount).toBe(2);
    expect(diff.removedCount).toBe(1);
    expect(diff.hunkLines.some((l) => l.kind === 'removed' && l.text === 'line 2')).toBe(true);
    expect(diff.hunkLines.some((l) => l.kind === 'added' && l.text === 'line 2 edited')).toBe(true);
    expect(diff.hunkLines.some((l) => l.kind === 'added' && l.text === 'line 4 added')).toBe(true);
  });

  it('stores API credentials strictly outside the bot workspace and masks keys in public API', async () => {
    const botDir = await makeTempDir('tome-ai-bot-');
    const cfgDir = await makeTempDir('tome-ai-cfg-');
    process.env.TOME_CONFIG_DIR = cfgDir;

    await writeTree(botDir, {
      'bot.yaml': `schemaVersion: 1\nkind: card\nid: sec\ncard: { name: SecBot }\nbuild: { timestamp: fixed:0 }\n`,
    });

    const srv = await startStudioServer({ targetDir: botDir, port: 0, watch: false });
    runningServers.push(srv);

    const saveResp = await fetch(`${srv.url}/api/ai/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        model: 'claude-3-7-sonnet-latest',
        apiKey: 'sk-ant-super-secret-9876',
        temperature: 0.3,
      }),
    });
    expect(saveResp.status).toBe(200);

    const getResp = await fetch(`${srv.url}/api/ai/config`);
    const pub = (await getResp.json()) as {
      provider: string;
      hasApiKey: boolean;
      apiKeyHint: string;
    };
    expect(pub.provider).toBe('anthropic');
    expect(pub.hasApiKey).toBe(true);
    expect(pub.apiKeyHint).toBe('••••9876');
    expect(JSON.stringify(pub)).not.toContain('sk-ant-super-secret');

    // Verify config file exists in cfgDir and NOT inside botDir
    expect(existsSync(path.join(cfgDir, 'ai-config.json'))).toBe(true);
    expect(existsSync(path.join(botDir, 'ai-config.json'))).toBe(false);
  });

  it('discovers skills docs, dry-run checks proposed edits before apply, and records highlighted changes', async () => {
    const botDir = await makeTempDir('tome-ai-diff-');
    await writeTree(botDir, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: diffbot
card: { name: DiffBot }
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
build: { timestamp: fixed:0 }
`,
      '.agents/skills/my-skill/SKILL.md': '# Custom Skill\nUse concise prose.\n',
      'lore/01-beacon.md': `---\nid: beacon\nname: Beacon\nkeys: [beacon]\norder: 600\n---\nOld text.\n`,
    });

    const srv = await startStudioServer({ targetDir: botDir, port: 0, watch: false });
    runningServers.push(srv);

    // Discovers .agents/skills/*/SKILL.md and creates skills.md
    expect(srv.getState().workspaceFiles.docs.skillDocs).toEqual(['.agents/skills/my-skill/SKILL.md']);
    const skRes = await fetch(`${srv.url}/api/create/skills-doc`, { method: 'POST' });
    expect(skRes.status).toBe(200);
    expect(srv.getState().workspaceFiles.docs.skillDocs).toContain('skills.md');

    // Dry-run preview catches broken order: 12px BEFORE touching disk
    const badPreview = await fetch(`${srv.url}/api/ai/preview-diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        edits: [
          {
            path: 'lore/01-beacon.md',
            content: `---\nid: beacon\nname: Beacon\nkeys: [beacon]\norder: 12px\n---\nBroken.\n`,
          },
        ],
      }),
    });
    expect(badPreview.status).toBe(200);
    const badData = (await badPreview.json()) as {
      dryRun: { ok: boolean; diagnostics: Array<{ code: string }> };
      diffs: Array<{ addedCount: number; removedCount: number }>;
    };
    expect(badData.dryRun.ok).toBe(false);
    expect(badData.dryRun.diagnostics.some((d) => d.code === 'SRC-002')).toBe(true);
    expect(badData.diffs[0]!.addedCount).toBeGreaterThan(0);

    // Disk must remain unchanged after preview
    const stillOld = await readFile(path.join(botDir, 'lore/01-beacon.md'), 'utf8');
    expect(stillOld).toContain('Old text.');

    // Apply valid AI edit and verify change highlight history
    const applyRes = await fetch(`${srv.url}/api/ai/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: 'AI 등대 설명 보강',
        edits: [
          {
            path: 'lore/01-beacon.md',
            content: `---\nid: beacon\nname: Beacon\nkeys: [beacon, 등대]\norder: 620\n---\nNew improved text.\n`,
          },
        ],
      }),
    });
    expect(applyRes.status).toBe(200);
    expect(srv.getState().ir!.lorebook.entries[0]!.order).toBe(620);

    const changesRes = await fetch(`${srv.url}/api/changes`);
    const changesJson = (await changesRes.json()) as {
      changes: Array<{ source: string; summary: string; files: Array<{ addedCount: number }> }>;
    };
    expect(changesJson.changes[0]!.source).toBe('ai');
    expect(changesJson.changes[0]!.summary).toBe('AI 등대 설명 보강');
    expect(changesJson.changes[0]!.files[0]!.addedCount).toBeGreaterThan(0);
  });
});
