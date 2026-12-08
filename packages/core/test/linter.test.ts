import { describe, expect, it } from 'vitest';
import { lintBotIR } from '../src/linter.js';
import { parseManifest } from '../src/manifest.js';
import { buildBotIR } from '../src/resolver.js';
import type { WorkspaceSnapshot } from '../src/types.js';

function runLint(manifestRaw: string, files: Record<string, string>) {
  const parsed = parseManifest(manifestRaw);
  expect(parsed.hasBlockingError).toBe(false);
  const snapshot: WorkspaceSnapshot = {
    manifestPath: 'bot.yaml',
    manifestRaw,
    files,
  };
  const ir = buildBotIR(parsed.manifest!, parsed.lineIndex, snapshot);
  return lintBotIR(ir, parsed.lineIndex, snapshot);
}

describe('static linter', () => {
  it('checks CBS-001..004 and maps emitted line back to authored body line', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: cbs-bot
card:
  name: CBS Bot
  toggles: "flag=Flag=select=On,Off"
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
`;
    const res = runLint(manifestRaw, {
      'lore/a.md': `---
id: a
name: Entry A
keys: [alpha]
toggle: flag
---
Line 1 ok
{{#when::flag::tis::0}}
body text {{:else}} inline else
{{// broken comment}}
{{#if 1}}old{{/if}}
`,
    });

    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain('CBS-001'); // unclosed #when
    expect(codes).toContain('CBS-002'); // multiline :else not on own line
    expect(codes).toContain('CBS-003'); // deprecated #if
    expect(codes).toContain('CBS-004'); // non-working {{// ...}}

    // CBS-001 with toggleWrap maps unclosed wrapper back to toggle declaration line 5 (never a generated line)
    // and mismatched inner tags to their authored body line.
    const cbs1 = res.diagnostics.find((d) => d.code === 'CBS-001')!;
    expect(cbs1.file).toBe('lore/a.md');
    expect(cbs1.line).toBe(5);
    const cbs2 = res.diagnostics.find((d) => d.code === 'CBS-002')!;
    expect(cbs2.line).toBe(9);
    const cbs4 = res.diagnostics.find((d) => d.code === 'CBS-004')!;
    expect(cbs4.line).toBe(10);
  });

  it('checks TOG-001, TOG-002, TOG-003, and VAR-001', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: tog-bot
card:
  name: Tog Bot
  toggles: |
    used=Used=select=On,Off
    unused=Unused=check
  defaultVariables: |
    good_var=1
    bad_var: 2
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
`;
    const res = runLint(manifestRaw, {
      'lore/a.md': `---
id: a
name: Entry A
keys: [alpha]
---
{{#when::used::tis::5}}bad index{{/when}}
{{#when::ghost::tis::0}}undeclared{{/when}}
`,
    });

    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain('TOG-001');
    expect(codes).toContain('TOG-002');
    expect(codes).toContain('TOG-003');
    expect(codes).toContain('VAR-001');
  });

  it('checks KEY-001..005 and DEC-001/DEC-002', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: key-bot
card:
  name: Key Bot
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
`;
    const res = runLint(manifestRaw, {
      'lore/a.md': `---
id: a
name: Shared Title
keys: []
---
@@activate
@@force
Body line
@@depth 0
`,
      'lore/b.md': `---
id: b
name: Shared Title
keys: [x]
---
Body B
`,
      'lore/c.md': `---
id: c
name: Bad Regex
keys: [not-a-regex]
useRegex: true
---
Body C
`,
    });

    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain('KEY-001'); // empty keys + @@activate
    expect(codes).toContain('KEY-003'); // 1-char key "x"
    expect(codes).toContain('KEY-004'); // invalid regex key
    expect(codes).toContain('KEY-005'); // duplicate title
    expect(codes).toContain('DEC-001'); // unknown @@force
    expect(codes).toContain('DEC-002'); // stray @@depth 0 below body
  });

  it('checks RGX-001..003 and MAN-002 passthrough collision', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: rgx-bot
card:
  name: Rgx Bot
scripts:
  - files: scripts.yaml
passthrough:
  risuai:
    toggles: "collision"
`;
    const res = runLint(manifestRaw, {
      'scripts.yaml': `- comment: bad regex
  type: editdisplay
  in: "[unclosed"
  out: "x"
  flag: "g"
  ableFlag: true
- comment: bad type and ignored flag
  type: editrequest
  in: "ok"
  out: "x"
  flag: "gi"
  ableFlag: false
`,
    });

    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain('MAN-002');
    expect(codes).toContain('RGX-001');
    expect(codes).toContain('RGX-002');
    expect(codes).toContain('RGX-003');
  });

  it('checks SSOT-001, SSOT-002, SSOT-003, BUDGET-001, and lint rule overrides', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: ssot-bot
card:
  name: SSOT Bot
  toggles: |
    =NPCs=group
    npc_a=NPC A=select=On,Off
    npc_orphan=Orphan=select=On,Off
    ==groupEnd
sources:
  - id: npcs
    files: npcs/*.md
    format: frontmatter
ssot:
  registries:
    - id: npc
      members: { sources: [npcs], key: toggle }
      mustEqual:
        - toggles: { group: "NPCs", types: [select] }
  requiredSections:
    appliesTo: { sources: [npcs] }
    heading: '^###\\s+(.+)$'
    sections:
      - Appearance
      - anyOf: ["Unique Ability", "Capability"]
      - Background
budget:
  maxTokens: 2
lint:
  rules:
    KEY-003: off
`;
    const res = runLint(manifestRaw, {
      'npcs/a.md': `---
id: npc-a
name: NPC A
keys: [a]
toggle: npc_a
alwaysActive: true
links: [missing-id]
---
### Appearance
Tall.
### Capability
Strong.
`,
    });

    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).not.toContain('KEY-003'); // suppressed via lint.rules
    expect(codes).toContain('SSOT-001'); // npc_orphan missing from members
    expect(codes).toContain('SSOT-002'); // missing Background (Capability satisfies anyOf!)
    expect(codes).toContain('SSOT-003'); // broken link missing-id
    expect(codes).toContain('BUDGET-001'); // alwaysActive exceeds 2 tokens
    expect(
      res.diagnostics.filter((d) => d.code === 'SSOT-002').map((d) => d.message),
    ).toEqual(['Entry "NPC A" is missing required section "Background"']);
  });
});
