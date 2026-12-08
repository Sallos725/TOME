import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'tome-m1-'): Promise<string> {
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

async function execCli(
  argv: string[],
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    cwd,
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
  });
  return { code, stdout, stderr };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

const HARBOR_FILES: Record<string, string> = {
  'bot.yaml': `schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor
folders:
  - id: places
    name: Places
sources:
  - id: sites
    files: lore/*.md
    format: frontmatter
    folder: places
    defaults: { order: 600 }
build:
  timestamp: fixed:0
`,
  'lore/01-beacon.md': `---
id: beacon
name: Beacon
keys: [beacon]
order: 720
---
The light turns once.
`,
  'lore/02-quay.md': `---
id: quay
name: Quay
keys: [quay]
---
The ferry docks here.
`,
};

describe('M1 contract acceptance cases', () => {
  it('Case 1: Minimal project (Harbor) — check, explain both IDs, probe, build twice byte-identically', async () => {
    const root = await makeTempDir('tome-harbor-');
    await writeTree(root, HARBOR_FILES);

    // check --json
    const chk = await execCli(['check', '--json', '--target', root], root);
    expect(chk.code).toBe(0);
    expect(JSON.parse(chk.stdout)).toEqual({
      diagnostics: [],
      summary: { error: 0, warn: 0, info: 0 },
    });

    // explain beacon & quay
    const expBeacon = await execCli(['explain', 'beacon', '--target', root], root);
    expect(expBeacon.code).toBe(0);
    expect(expBeacon.stdout).toContain('order: 720 [meta source=sites at lore/01-beacon.md:5]');

    const expQuay = await execCli(['explain', 'quay', '--target', root], root);
    expect(expQuay.code).toBe(0);
    expect(expQuay.stdout).toContain('order: 600 [sourceDefaults source=sites at bot.yaml:14]');

    // probe single message
    const prb = await execCli(['probe', 'beacon', '--target', root], root);
    expect(prb.code).toBe(0);
    expect(prb.stdout).toContain('Probe matched 1 entry(ies)');
    expect(prb.stdout).toContain('- beacon ("Beacon")');
    expect(prb.stdout).not.toContain('- quay');

    // probe --input scenario.json --seed 7
    const scenPath = path.join(root, 'scenario.json');
    await writeFile(
      scenPath,
      JSON.stringify({
        messages: [{ role: 'user', content: 'beacon' }],
        toggles: {},
        variables: {},
      }),
      'utf8',
    );
    const prbFile = await execCli(
      ['probe', '--input', 'scenario.json', '--seed', '7', '--target', root],
      root,
    );
    expect(prbFile.code).toBe(0);
    expect(prbFile.stdout).toContain('- beacon ("Beacon")');

    // build twice into separate directories and compare byte-for-byte
    const out1 = path.join(root, 'out1');
    const out2 = path.join(root, 'out2');
    const b1 = await execCli(['build', '--target', root, '--out', out1], root);
    const b2 = await execCli(['build', '--target', root, '--out', out2], root);
    expect(b1.code).toBe(0);
    expect(b2.code).toBe(0);

    for (const name of ['harbor.json', 'lorebook_export.json', 'regex_export.json']) {
      const buf1 = await readFile(path.join(out1, name));
      const buf2 = await readFile(path.join(out2, name));
      expect(buf1.equals(buf2)).toBe(true);
    }

    const regexParsed = JSON.parse(await readFile(path.join(out1, 'regex_export.json'), 'utf8'));
    expect(regexParsed).toEqual({ type: 'regex', data: [] });
  });

  it('Case 2: Legacy multi-file source — same basename tie-break and inner Markdown heading', async () => {
    const root = await makeTempDir('tome-legacy-');
    await writeTree(root, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: legacy
card:
  name: Legacy
sources:
  - id: npcs
    files: npcs/**/*.md
    sort: name
    format: heading-blocks
build:
  timestamp: fixed:0
`,
      'npcs/b/twin.md': `## Beta Twin
<!-- keys: beta | order: 500 -->
\`\`\`markdown
### Inner Heading Inside Body
Beta text.
\`\`\`
`,
      'npcs/a/twin.md': `## Alpha Twin
<!-- keys: alpha | order: 500 -->
\`\`\`markdown
Alpha text.
\`\`\`
`,
    });

    const chk = await execCli(['check', '--json', '--target', root], root);
    expect(chk.code).toBe(0);
    expect(JSON.parse(chk.stdout).diagnostics).toEqual([]);

    const bld = await execCli(['build', '--target', root], root);
    expect(bld.code).toBe(0);
    const lore = JSON.parse(await readFile(path.join(root, 'dist', 'lorebook_export.json'), 'utf8'));
    expect(lore.data.map((e: { comment: string }) => e.comment)).toEqual([
      'Alpha Twin',
      'Beta Twin',
    ]);
  });

  it('Case 3: Invalid edit after good build — SRC-002 at metadata line, exit 1, unchanged output bytes, repair succeeds', async () => {
    const root = await makeTempDir('tome-invalid-edit-');
    await writeTree(root, HARBOR_FILES);

    const b1 = await execCli(['build', '--target', root], root);
    expect(b1.code).toBe(0);
    const prevCardBytes = await readFile(path.join(root, 'dist', 'harbor.json'));

    // Introduce invalid order: 12px on line 5
    await writeFile(
      path.join(root, 'lore/01-beacon.md'),
      `---
id: beacon
name: Beacon
keys: [beacon]
order: 12px
---
The light turns once.
`,
      'utf8',
    );

    const chkBad = await execCli(['check', '--json', '--target', root], root);
    expect(chkBad.code).toBe(1);
    const parsedChk = JSON.parse(chkBad.stdout);
    expect(parsedChk.diagnostics[0]).toMatchObject({
      code: 'SRC-002',
      file: 'lore/01-beacon.md',
      line: 5,
    });

    const bBad = await execCli(['build', '--target', root], root);
    expect(bBad.code).toBe(1);

    // Output bytes must remain completely untouched
    const afterBadBytes = await readFile(path.join(root, 'dist', 'harbor.json'));
    expect(afterBadBytes.equals(prevCardBytes)).toBe(true);

    // Repair and rebuild
    await writeFile(path.join(root, 'lore/01-beacon.md'), HARBOR_FILES['lore/01-beacon.md']!, 'utf8');
    const bGood = await execCli(['build', '--target', root], root);
    expect(bGood.code).toBe(0);
  });

  it('Case 4: Source coverage — broken legacy fence, missing configured input, duplicate explicit ID', async () => {
    // 4a: Broken legacy fence
    const root1 = await makeTempDir('tome-cov-fence-');
    await writeTree(root1, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: cov1
card: { name: Cov1 }
sources:
  - id: s1
    files: lore.md
    format: heading-blocks
build: { timestamp: fixed:0 }
`,
      'lore.md': `## Broken Entry
<!-- keys: a -->
\`\`\`markdown
unclosed fence
`,
    });
    const r1 = await execCli(['build', '--target', root1], root1);
    expect(r1.code).toBe(1);
    expect(r1.stderr).toContain('lore.md:1');
    expect(r1.stderr).toContain('SRC-001');

    // 4b: Missing configured input
    const root2 = await makeTempDir('tome-cov-missing-');
    await writeTree(root2, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: cov2
card: { name: Cov2 }
sources:
  - id: s1
    files: missing/*.md
    format: frontmatter
build: { timestamp: fixed:0 }
`,
    });
    const r2 = await execCli(['build', '--target', root2], root2);
    expect(r2.code).toBe(1);
    expect(r2.stderr).toContain('SRC-001');

    // 4c: Duplicate explicit ID identifies both origins
    const root3 = await makeTempDir('tome-cov-dupid-');
    await writeTree(root3, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: cov3
card: { name: Cov3 }
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
build: { timestamp: fixed:0 }
`,
      'lore/01.md': `---\nid: same\nname: First\nkeys: [a]\n---\nOne\n`,
      'lore/02.md': `---\nid: same\nname: Second\nkeys: [b]\n---\nTwo\n`,
    });
    const r3 = await execCli(['check', '--json', '--target', root3], root3);
    expect(r3.code).toBe(1);
    const diags = JSON.parse(r3.stdout).diagnostics;
    const dup = diags.find((d: { code: string }) => d.code === 'MAN-003');
    expect(dup.file).toBe('lore/02.md');
    expect(dup.related[0].file).toBe('lore/01.md');
  });

  it('Case 5: Transforms and simulation — leading decorator, inner toggle, folder wrapper, toggle on vs off', async () => {
    const root = await makeTempDir('tome-xform-');
    await writeTree(root, {
      'bot.yaml': `schemaVersion: 1
kind: card
id: xform
card:
  name: Xform
  toggles: |
    outer=Outer=select=On,Off
    inner=Inner=select=On,Off
folders:
  - id: sub
    name: Sub
    toggleWrap: { outer: ["outer::tis::0"] }
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
    folder: sub
build: { timestamp: fixed:0 }
`,
      'lore/01.md': `---
id: e1
name: Wrapped
keys: [spark]
toggle: inner
---
@@depth 0
Secret lore revealed when active.
`,
    });

    const bld = await execCli(['build', '--target', root], root);
    expect(bld.code).toBe(0);
    const lore = JSON.parse(await readFile(path.join(root, 'dist', 'lorebook_export.json'), 'utf8'));
    const entryContent: string = lore.data[1].content;
    // Decorator remains first
    expect(entryContent.startsWith('@@depth 0\n{{#when::outer::tis::0}}{{#when::inner::tis::0}}\n')).toBe(true);

    // Probe with inner toggle ON (0) vs OFF (1)
    await writeFile(
      path.join(root, 'on.json'),
      JSON.stringify({
        messages: [{ role: 'user', content: 'spark' }],
        toggles: { outer: '0', inner: '0' },
        variables: {},
      }),
      'utf8',
    );
    await writeFile(
      path.join(root, 'off.json'),
      JSON.stringify({
        messages: [{ role: 'user', content: 'spark' }],
        toggles: { outer: '0', inner: '1' },
        variables: {},
      }),
      'utf8',
    );

    const pOn = await execCli(
      ['probe', '--input', 'on.json', '--seed', '7', '--json', '--target', root],
      root,
    );
    const pOff = await execCli(
      ['probe', '--input', 'off.json', '--seed', '7', '--json', '--target', root],
      root,
    );
    expect(pOn.code).toBe(0);
    expect(pOff.code).toBe(0);
    const onObj = JSON.parse(pOn.stdout);
    const offObj = JSON.parse(pOff.stdout);
    expect(onObj.matched[0].emptyEvaluatedBody).toBe(false);
    expect(onObj.matched[0].estimatedTokens).toBeGreaterThan(0);
    expect(offObj.matched[0].emptyEvaluatedBody).toBe(true);
    expect(offObj.matched[0].estimatedTokens).toBe(0);
  });

  it('returns exit 2 for missing manifest, busy destination lock, and invalid timestamp source', async () => {
    const empty = await makeTempDir('tome-empty-');
    const rMissing = await execCli(['check', '--target', empty], empty);
    expect(rMissing.code).toBe(2);

    const root = await makeTempDir('tome-lock-');
    await writeTree(root, HARBOR_FILES);
    const distDir = path.join(root, 'dist');
    await mkdir(distDir, { recursive: true });
    await writeFile(path.join(distDir, '.tome-build.lock'), '99999\n', 'utf8');
    const rBusy = await execCli(['build', '--target', root], root);
    expect(rBusy.code).toBe(2);
    expect(rBusy.stderr).toContain('busy');
    await rm(path.join(distDir, '.tome-build.lock'));

    // Non-git directory with default git timestamp exits 2 with hint
    const noGit = await makeTempDir('tome-nogit-');
    await writeTree(noGit, {
      'bot.yaml': `schemaVersion: 1\nkind: card\nid: ng\ncard: { name: NG }\n`,
    });
    const rNoGit = await execCli(['build', '--target', noGit], noGit);
    expect(rNoGit.code).toBe(2);
    expect(rNoGit.stderr).toContain('Hint:');
  });
});
