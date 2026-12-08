import { describe, expect, it } from 'vitest';
import { parseDecoratorsFromText, VERIFIED_DECORATORS } from '../src/decorators.js';
import { readSourceFile } from '../src/readers.js';
import type { SourceManifestSpec } from '../src/types.js';

describe('format readers', () => {
  it('reads frontmatter files with exact key spans and body line mappings', () => {
    const src: SourceManifestSpec = {
      id: 'sites',
      files: 'lore/*.md',
      format: 'frontmatter',
    };
    const content = `---
id: beacon
name: Beacon
keys: [beacon]
order: 720
---
The light turns once.
`;
    const res = readSourceFile(src, 'lore/01-beacon.md', content);
    expect(res.diagnostics).toEqual([]);
    expect(res.blocks).toHaveLength(1);
    const b = res.blocks[0]!;
    expect(b.title).toBe('Beacon');
    expect(b.meta.order).toBe(720);
    expect(b.metaSpans.order).toEqual({ file: 'lore/01-beacon.md', startLine: 5, endLine: 5 });
    expect(b.body).toBe('The light turns once.');
    expect(b.bodyLines).toEqual([7]);
  });

  it('reads heading-blocks, consumes inner headings as content, and maps aliases', () => {
    const src: SourceManifestSpec = {
      id: 'npcs',
      files: 'bot/npcs/**/*.md',
      format: 'heading-blocks',
      metaAliases: { 'trigger keys': 'keys' },
      ignoreHeadings: ['^\\[EVT-\\d+ ~'],
    };
    const content = `## [EVT-01 ~ EVT-05] Event Group

## [01] Oh Se-jin
<!-- Trigger Keys: 오세진, 세진 | order: 780 | toggle=NPC_Oh_Sejin | alwaysactive: false -->
\`\`\`markdown
### Appearance & Presence
Sharp coat.

## Background
Investigator.
\`\`\`
`;
    const res = readSourceFile(src, 'bot/npcs/01.md', content);
    expect(res.diagnostics).toEqual([]);
    expect(res.blocks).toHaveLength(1);
    const b = res.blocks[0]!;
    expect(b.title).toBe('[01] Oh Se-jin');
    expect(b.meta.keys).toBe('오세진, 세진');
    expect(b.meta.order).toBe('780');
    expect(b.meta.toggle).toBe('NPC_Oh_Sejin');
    expect(b.meta.alwaysActive).toBe('false');
    expect(b.body).toContain('### Appearance & Presence');
    expect(b.body).toContain('## Background');
    expect(b.bodyLines).toEqual([6, 7, 8, 9, 10]);
  });

  it('reports SRC-001 on malformed heading-blocks and SRC-003 on valueless meta segments', () => {
    const src: SourceManifestSpec = {
      id: 'lore',
      files: 'lore.md',
      format: 'heading-blocks',
    };
    const content = `## Broken Heading
No comment here.

## Valid With Flag
<!-- Always Active | order: 500 -->
\`\`\`markdown
Hello
\`\`\`
`;
    const res = readSourceFile(src, 'lore.md', content);
    expect(res.diagnostics.some((d) => d.code === 'SRC-001' && d.line === 1)).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'SRC-003' && d.line === 5)).toBe(true);
    expect(res.blocks).toHaveLength(1);
    expect(res.blocks[0]!.meta['always active']).toBe('');
  });

  it('reads whole-file with stripPattern and preserves original line numbers', () => {
    const src: SourceManifestSpec = {
      id: 'npc_list',
      files: 'NPC_List.md',
      format: 'whole-file',
      stripPattern: { pattern: '^<!--.*?-->\\r?\\n', flags: 'gm' },
    };
    const content = `<!-- header comment -->
Line A
Line B
`;
    const res = readSourceFile(src, 'NPC_List.md', content);
    expect(res.diagnostics).toEqual([]);
    expect(res.blocks[0]!.body).toBe('Line A\nLine B');
    expect(res.blocks[0]!.bodyLines).toEqual([2, 3]);
  });
});

describe('decorators parser', () => {
  it('parses leading decorators and detects stray decorators below body', () => {
    const text = `@@depth 0
@@@role system
@@additional_keys alpha, beta
Body text here
@@activate
`;
    const parsed = parseDecoratorsFromText(text, [10, 11, 12, 13, 14]);
    expect(parsed.leadingCount).toBe(3);
    expect(parsed.decorators).toEqual([
      { name: 'depth', args: ['0'], fallback: false, line: 10 },
      { name: 'role', args: ['system'], fallback: true, line: 11 },
      { name: 'additional_keys', args: ['alpha', 'beta'], fallback: false, line: 12 },
    ]);
    expect(parsed.strayLineIndices).toEqual([4]);
    expect(VERIFIED_DECORATORS.has('depth')).toBe(true);
    expect(VERIFIED_DECORATORS.has('force')).toBe(false);
  });
});
