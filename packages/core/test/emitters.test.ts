import { describe, expect, it } from 'vitest';
import { compileProject, explainEntry } from '../src/compiler.js';
import type { WorkspaceSnapshot } from '../src/types.js';

const HARBOR_MANIFEST = `schemaVersion: 1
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
`;

const HARBOR_SNAPSHOT: WorkspaceSnapshot = {
  manifestPath: 'bot.yaml',
  manifestRaw: HARBOR_MANIFEST,
  files: {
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
  },
};

describe('emitters and compiler', () => {
  it('compiles Harbor into deterministic byte-identical V3 card, lorebook, and regex artifacts', () => {
    const run1 = compileProject(HARBOR_SNAPSHOT, { timestamp: 0 });
    const run2 = compileProject(HARBOR_SNAPSHOT, { timestamp: 0 });

    expect(run1.hasErrors).toBe(false);
    expect(run1.diagnostics).toEqual([]);
    expect(run1.artifacts).toHaveLength(3);
    expect(run1.artifacts).toEqual(run2.artifacts);

    const cardArt = run1.artifacts!.find((a) => a.kind === 'card')!;
    const loreArt = run1.artifacts!.find((a) => a.kind === 'lorebook')!;
    const regexArt = run1.artifacts!.find((a) => a.kind === 'regex')!;

    expect(cardArt.filename).toBe('harbor.json');
    expect(loreArt.filename).toBe('lorebook_export.json');
    expect(regexArt.filename).toBe('regex_export.json');

    // No final newline (§5.4)
    expect(cardArt.content.endsWith('\n')).toBe(false);
    expect(loreArt.content.endsWith('\n')).toBe(false);
    expect(regexArt.content.endsWith('\n')).toBe(false);

    // Exact parsed regex export for empty script list
    expect(JSON.parse(regexArt.content)).toEqual({ type: 'regex', data: [] });

    // Lorebook export structure
    const lore = JSON.parse(loreArt.content);
    expect(lore.type).toBe('risu');
    expect(lore.ver).toBe(1);
    expect(lore.data).toHaveLength(3);
    expect(lore.data[0]).toEqual({
      key: '\uf000folder:harbor-places',
      comment: 'Places',
      content: '',
      mode: 'folder',
      insertorder: 100,
      alwaysActive: false,
      secondkey: '',
      selective: false,
      bookVersion: 2,
    });
    expect(lore.data[1].comment).toBe('Beacon');
    expect(lore.data[1].insertorder).toBe(720);
    expect(lore.data[1].folder).toBe('\uf000folder:harbor-places');
    expect(lore.data[1].extentions).toEqual({ risu_case_sensitive: false });
    expect(lore.data[2].comment).toBe('Quay');
    expect(lore.data[2].insertorder).toBe(600);

    // V3 Card structure
    const card = JSON.parse(cardArt.content);
    expect(card.spec).toBe('chara_card_v3');
    expect(card.spec_version).toBe('3.0');
    expect(card.data.first_mes).toBe('');
    expect(card.data.alternate_greetings).toEqual([]);
    expect(card.data.creation_date).toBe(0);
    expect(card.data.modification_date).toBe(0);
    expect(card.data.character_book.entries).toHaveLength(3);
    expect(card.data.character_book.entries[0].mode).toBe('folder');
    expect(card.data.character_book.entries[1].name).toBe('Beacon');
    expect(card.data.character_book.entries[1].secondary_keys).toBeUndefined();
    expect(card.data.character_book.entries[2].name).toBe('Quay');
  });

  it('sorts passthrough object keys recursively by Unicode code point', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: pass
card:
  name: Pass
passthrough:
  risuai:
    zKey: { b: 1, a: 2 }
    aKey: [3, 1, 2]
`;
    const res = compileProject(
      { manifestPath: 'bot.yaml', manifestRaw, files: {} },
      { timestamp: 10 },
    );
    expect(res.hasErrors).toBe(false);
    const cardJson = res.artifacts!.find((a) => a.kind === 'card')!.content;
    const idxAKey = cardJson.indexOf('"aKey"');
    const idxZKey = cardJson.indexOf('"zKey"');
    const idxInnerA = cardJson.indexOf('"a": 2');
    const idxInnerB = cardJson.indexOf('"b": 1');
    expect(idxAKey).toBeLessThan(idxZKey);
    expect(idxInnerA).toBeLessThan(idxInnerB);
  });

  it('supports explainEntry lookup by exact ID, exact title, and detects ambiguity', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: exp
card:
  name: Exp
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
`;
    const res = compileProject({
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'lore/a.md': `---\nid: one\nname: Twin\nkeys: [a]\n---\nA\n`,
        'lore/b.md': `---\nid: two\nname: Twin\nkeys: [b]\n---\nB\n`,
        'lore/c.md': `---\nid: three\nname: Solo\nkeys: [c]\n---\nC\n`,
      },
    });
    expect(explainEntry(res.ir!, 'one')).toMatchObject({ ok: true, matchedBy: 'id' });
    expect(explainEntry(res.ir!, 'Solo')).toMatchObject({ ok: true, matchedBy: 'title' });
    expect(explainEntry(res.ir!, 'Twin')).toMatchObject({
      ok: false,
      reason: 'ambiguous',
      candidates: [
        { id: 'one', title: 'Twin' },
        { id: 'two', title: 'Twin' },
      ],
    });
    expect(explainEntry(res.ir!, 'nope')).toEqual({ ok: false, reason: 'not_found' });
  });
});
