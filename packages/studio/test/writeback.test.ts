import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertInsideWorkspace,
  startStudioServer,
  type RunningStudioServer,
} from '../src/server/index.js';

const tempDirs: string[] = [];
const runningServers: RunningStudioServer[] = [];
const origConfigDir = process.env.TOME_CONFIG_DIR;

async function makeTempDir(prefix = 'tome-wb-'): Promise<string> {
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

describe('minimal-diff write-back engine (ADR-0006)', () => {
  it('blocks path traversal escaping the workspace', async () => {
    const root = await makeTempDir();
    expect(() => assertInsideWorkspace(root, '../secret.txt')).toThrow(/escapes workspace/);
    expect(() => assertInsideWorkspace(root, '/etc/passwd')).toThrow(/escapes workspace/);
  });

  it('surgically edits a heading-blocks entry without touching sibling blocks or comments', async () => {
    const root = await makeTempDir();
    const originalFile = `## [GROUP 01 ~ 02] Untouched Header

## [01] Alpha Character
<!-- Trigger Keys: 알파, Alpha | order: 780 | toggle=NPC_Alpha -->
\`\`\`markdown
### Appearance
Original Alpha text.
\`\`\`

## [02] Beta Character
<!-- Trigger Keys: 베타 | order: 780 | toggle=NPC_Beta -->
\`\`\`markdown
### Appearance
Untouched Beta text.
\`\`\`
`;
    await writeTree(root, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: wb-legacy
card:
  name: Legacy WB
  toggles: |
    NPC_Alpha=Alpha=select=On,Off
    NPC_Beta=Beta=select=On,Off
sources:
  - id: npcs
    files: npcs.md
    format: heading-blocks
    ignoreHeadings: ['^\\[GROUP']
    metaAliases: { 'trigger keys': 'keys' }
    rules:
      - title: { stripPattern: '^\\[\\d+\\]\\s*' }
build: { timestamp: fixed:0 }
`,
      'npcs.md': originalFile,
    });

    const srv = await startStudioServer({ targetDir: root, port: 0, watch: false });
    runningServers.push(srv);

    const alpha = srv.getState().ir!.lorebook.entries.find((e) => e.title === 'Alpha Character')!;
    const resp = await fetch(`${srv.url}/api/save/entry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: alpha.uid,
        title: 'Alpha Updated',
        keys: ['알파', 'Alpha', '에이스'],
        order: 810,
        body: '### Appearance\nUpdated Alpha text.',
      }),
    });
    expect(resp.status).toBe(200);

    const updatedFile = await readFile(path.join(root, 'npcs.md'), 'utf8');
    // Group header and sibling Beta block MUST remain completely untouched!
    expect(updatedFile).toContain('## [GROUP 01 ~ 02] Untouched Header');
    expect(updatedFile).toContain(
      `## [02] Beta Character\n<!-- Trigger Keys: 베타 | order: 780 | toggle=NPC_Beta -->\n\`\`\`markdown\n### Appearance\nUntouched Beta text.\n\`\`\``,
    );
    // Alpha prefix "[01] " and "Trigger Keys:" alias preserved!
    expect(updatedFile).toContain('## [01] Alpha Updated');
    expect(updatedFile).toContain('Trigger Keys: 알파, Alpha, 에이스 | order: 810 | toggle=NPC_Alpha');
    expect(updatedFile).toContain('Updated Alpha text.');
  });

  it('surgically edits a frontmatter entry preserving YAML comments & custom meta, and creates new entries', async () => {
    const root = await makeTempDir();
    await writeTree(root, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: wb-fm
card: { name: FM WB }
sources:
  - id: sites
    files: lore/*.md
    format: frontmatter
build: { timestamp: fixed:0 }
`,
      'lore/01-beacon.md': `---
# Keep this comment
id: beacon
name: Beacon
keys: [beacon]
order: 720
faction: harbor-guild
---
Original body.
`,
    });

    const srv = await startStudioServer({ targetDir: root, port: 0, watch: false });
    runningServers.push(srv);

    const beacon = srv.getState().ir!.lorebook.entries[0]!;
    const saveRes = await fetch(`${srv.url}/api/save/entry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: beacon.uid,
        order: 750,
        keys: ['beacon', '등대'],
        body: 'Edited body.',
      }),
    });
    expect(saveRes.status).toBe(200);

    const updatedFm = await readFile(path.join(root, 'lore/01-beacon.md'), 'utf8');
    expect(updatedFm).toContain('# Keep this comment');
    expect(updatedFm).toContain('faction: harbor-guild');
    expect(updatedFm).toContain('order: 750');
    expect(updatedFm).toContain('등대');
    expect(updatedFm).toContain('Edited body.');

    // Create a brand new frontmatter entry
    const createRes = await fetch(`${srv.url}/api/create/entry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceId: 'sites',
        targetFile: 'lore/02-lighthouse.md',
        id: 'lighthouse',
        title: '등대지기',
        keys: ['등대지기'],
        order: 650,
        alwaysActive: false,
        body: '항구 끝 등대를 지키는 노인.',
      }),
    });
    expect(createRes.status).toBe(200);
    expect(srv.getState().ir!.lorebook.entries.map((e) => e.id)).toContain('lighthouse');
  });

  it('patches bot.yaml card meta preserving comments, creates greeting, and deletes heading-block surgically', async () => {
    const root = await makeTempDir();
    await writeTree(root, {
      'bot.yaml': `# Top manifest comment
schemaVersion: 1
kind: card
id: meta-test
card:
  name: Old Name
  version: v1
  greetings:
    files: greetings/*.md
    sort: name
sources:
  - id: s1
    files: lore.md
    format: heading-blocks
build:
  timestamp: fixed:0
`,
      'greetings/01.md': 'First hello',
      'lore.md': `## Block One
<!-- keys: one | order: 500 -->
\`\`\`markdown
Keep me.
\`\`\`

## Block Two
<!-- keys: two | order: 500 -->
\`\`\`markdown
Delete me.
\`\`\`
`,
    });

    const srv = await startStudioServer({ targetDir: root, port: 0, watch: false });
    runningServers.push(srv);

    // 1. Patch card meta in bot.yaml preserving comment
    const metaRes = await fetch(`${srv.url}/api/save/card-meta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'New Name',
        nickname: 'NN',
        version: 'v2',
        creator: 'Grant',
        tags: ['Urban', 'Korean'],
      }),
    });
    expect(metaRes.status).toBe(200);
    const botYaml = await readFile(path.join(root, 'bot.yaml'), 'utf8');
    expect(botYaml).toContain('# Top manifest comment');
    expect(srv.getState().ir!.card.name).toBe('New Name');
    expect(srv.getState().ir!.card.tags).toEqual(['Urban', 'Korean']);

    // 2. Create a new greeting file
    const grRes = await fetch(`${srv.url}/api/create/greeting`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: '02.md', content: 'Second greeting!' }),
    });
    expect(grRes.status).toBe(200);
    expect(srv.getState().ir!.card.alternateGreetings).toEqual(['Second greeting!']);

    // 3. Surgically delete Block Two, keeping Block One untouched
    const blockTwo = srv.getState().ir!.lorebook.entries.find((e) => e.title === 'Block Two')!;
    const delRes = await fetch(`${srv.url}/api/delete/entry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: blockTwo.uid }),
    });
    expect(delRes.status).toBe(200);
    const loreAfter = await readFile(path.join(root, 'lore.md'), 'utf8');
    expect(loreAfter).toContain('## Block One');
    expect(loreAfter).toContain('Keep me.');
    expect(loreAfter).not.toContain('## Block Two');
    expect(srv.getState().ir!.lorebook.entries.map((e) => e.title)).toEqual(['Block One']);
  });

  it('discovers SSOT docs, auto-numbers ADRs, scaffolds AGENTS.md, and builds AI context bundle', async () => {
    const root = await makeTempDir();
    await writeTree(root, {
      'bot.yaml': `schemaVersion: 1\nkind: card\nid: gov\ncard: { name: GovBot }\nbuild: { timestamp: fixed:0 }\n`,
      'world/00_Bible.md': '# World Bible\nCore setting rules.\n',
    });

    const srv = await startStudioServer({ targetDir: root, port: 0, watch: false });
    runningServers.push(srv);

    expect(srv.getState().workspaceFiles.docs.worldDocs).toEqual(['world/00_Bible.md']);
    expect(srv.getState().workspaceFiles.docs.agentGuides).toEqual([]);

    // Scaffold AGENTS.md
    const agRes = await fetch(`${srv.url}/api/create/agents-guide`, { method: 'POST' });
    expect(agRes.status).toBe(200);
    expect(srv.getState().workspaceFiles.docs.agentGuides).toEqual(['AGENTS.md']);

    // Create ADR 0001 & 0002 sequentially
    const adr1 = await fetch(`${srv.url}/api/create/adr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Tone Policy', slug: 'tone-policy' }),
    });
    expect(adr1.status).toBe(200);
    const adr2 = await fetch(`${srv.url}/api/create/adr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'HUD Layout', slug: 'hud-layout' }),
    });
    expect(adr2.status).toBe(200);
    const adr2Json = (await adr2.json()) as { id: string; path: string };
    expect(adr2Json.id).toBe('0002');
    expect(adr2Json.path).toBe('docs/adr/0002-hud-layout.md');
    expect(srv.getState().workspaceFiles.docs.adrs).toContain('docs/adr/0001-tone-policy.md');
    expect(srv.getState().workspaceFiles.docs.adrs).toContain('docs/adr/0002-hud-layout.md');

    // AI context bundle includes AGENTS.md + ADRs + World SSOT list
    const ctxRes = await fetch(`${srv.url}/api/ai-context`);
    expect(ctxRes.status).toBe(200);
    const ctxJson = (await ctxRes.json()) as { markdown: string; includedFiles: string[] };
    expect(ctxJson.includedFiles).toContain('AGENTS.md');
    expect(ctxJson.includedFiles).toContain('docs/adr/0001-tone-policy.md');
    expect(ctxJson.markdown).toContain('GovBot');
    expect(ctxJson.markdown).toContain('world/00_Bible.md');
  });
});
