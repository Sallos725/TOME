import { describe, expect, it } from 'vitest';
import { parseManifest } from '../src/manifest.js';
import { buildBotIR } from '../src/resolver.js';
import {
  applyToggleWrap,
  minifyStyleCss,
  parseToggleSyntax,
  resolveEmittedLine,
} from '../src/transforms.js';
import type { WorkspaceSnapshot } from '../src/types.js';

describe('resolver and transforms', () => {
  it('resolves Harbor worked example with exact provenance spans', () => {
    const manifestRaw = `schemaVersion: 1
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
    const parsed = parseManifest(manifestRaw);
    expect(parsed.hasBlockingError).toBe(false);

    const snapshot: WorkspaceSnapshot = {
      manifestPath: 'bot.yaml',
      manifestRaw,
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

    const ir = buildBotIR(parsed.manifest!, parsed.lineIndex, snapshot);
    expect(ir.diagnostics).toEqual([]);
    expect(ir.lorebook.folders).toHaveLength(1);
    expect(ir.lorebook.folders[0]!.refString).toBe('\uf000folder:harbor-places');
    expect(ir.lorebook.entries.map((e) => e.id)).toEqual(['beacon', 'quay']);

    const beacon = ir.lorebook.entries[0]!;
    const quay = ir.lorebook.entries[1]!;
    expect(beacon.order).toBe(720);
    expect(beacon.provenance.order).toEqual({
      layer: 'meta',
      sourceId: 'sites',
      span: { file: 'lore/01-beacon.md', startLine: 5, endLine: 5 },
    });
    expect(quay.order).toBe(600);
    expect(quay.provenance.order).toEqual({
      layer: 'sourceDefaults',
      sourceId: 'sites',
      span: { file: 'bot.yaml', startLine: 14, endLine: 14 },
    });
  });

  it('hoists decorators above toggleWrap and maps emitted lines accurately', () => {
    const wrapped = applyToggleWrap({
      body: '@@depth 0\nAuthored body line',
      bodyLines: [10, 11],
      toggle: 'NPC_A',
      toggleSpan: { file: 'npc.md', startLine: 4, endLine: 4 },
      test: 'tis::0',
      outerConditions: [
        {
          condition: 'faction::tis::0',
          span: { file: 'bot.yaml', startLine: 20, endLine: 20 },
        },
      ],
    });

    expect(wrapped.emitted).toBe(
      '@@depth 0\n{{#when::faction::tis::0}}{{#when::NPC_A::tis::0}}\nAuthored body line\n{{/when}}{{/when}}',
    );

    const mockEntry = {
      sourceMap: wrapped.sourceMap,
      bodyLines: [10, 11],
      origin: { file: 'npc.md', startLine: 1, endLine: 11 },
    };

    // Line 1: hoisted decorator -> authored line 10
    expect(resolveEmittedLine(mockEntry, 1)).toEqual({
      kind: 'body',
      span: { file: 'npc.md', startLine: 10, endLine: 10 },
    });
    // Line 2: generated opening wrapper -> config + toggle spans
    expect(resolveEmittedLine(mockEntry, 2)).toEqual({
      kind: 'generated',
      generatedBy: [
        { file: 'bot.yaml', startLine: 20, endLine: 20 },
        { file: 'npc.md', startLine: 4, endLine: 4 },
      ],
    });
    // Line 3: authored body line -> authored line 11
    expect(resolveEmittedLine(mockEntry, 3)).toEqual({
      kind: 'body',
      span: { file: 'npc.md', startLine: 11, endLine: 11 },
    });
    // Line 4: generated closing wrapper -> generated
    expect(resolveEmittedLine(mockEntry, 4).kind).toBe('generated');
  });

  it('rejects non-integer order like 12px with SRC-002 at exact metadata line', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor
sources:
  - id: sites
    files: lore/*.md
    format: frontmatter
`;
    const parsed = parseManifest(manifestRaw);
    const ir = buildBotIR(parsed.manifest!, parsed.lineIndex, {
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'lore/01-beacon.md': `---
id: beacon
name: Beacon
keys: [beacon]
order: 12px
---
The light turns once.
`,
      },
    });
    const err = ir.diagnostics.find((d) => d.code === 'SRC-002');
    expect(err).toBeDefined();
    expect(err?.file).toBe('lore/01-beacon.md');
    expect(err?.line).toBe(5);
  });

  it('clears inherited keys when force.keys is empty and detects duplicate IDs with both origins', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: test
card:
  name: Test
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
    force: { keys: [] }
`;
    const parsed = parseManifest(manifestRaw);
    const ir = buildBotIR(parsed.manifest!, parsed.lineIndex, {
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'lore/a.md': `---
id: dup
name: First
keys: [alpha, beta]
---
Body A
`,
        'lore/b.md': `---
id: dup
name: Second
keys: [gamma]
---
Body B
`,
      },
    });
    expect(ir.lorebook.entries[0]!.keys).toEqual([]);
    const dupErr = ir.diagnostics.find((d) => d.code === 'MAN-003');
    expect(dupErr).toBeDefined();
    expect(dupErr?.file).toBe('lore/b.md');
    expect(dupErr?.related?.[0]?.file).toBe('lore/a.md');
  });

  it('minifies CSS identically to afterglow-compat and parses toggle syntax', () => {
    const css = `/* comment */
.ag-hud {
  color: #fff;
  margin: 0;
}
`;
    expect(minifyStyleCss(css, 'afterglow-compat')).toBe(
      '<style>.ag-hud{color:#fff;margin:0}</style>',
    );

    const togglesRes = parseToggleSyntax(
      `=Main Group=group
hud=Meta HUD=select=Basic,Extended,Off
anticliche=Anti Cliche
==groupEnd`,
      'bot/Toggles.md',
      5,
    );
    expect(togglesRes.diagnostics).toEqual([]);
    expect(togglesRes.toggles[1]).toEqual({
      key: 'hud',
      label: 'Meta HUD',
      type: 'select',
      options: ['Basic', 'Extended', 'Off'],
      line: 6,
      group: 'Main Group',
      file: 'bot/Toggles.md',
    });
  });
});
