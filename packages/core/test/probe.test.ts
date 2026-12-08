import { describe, expect, it } from 'vitest';
import { createSeededRng, evaluateCbsSubset } from '../src/cbs.js';
import { parseManifest } from '../src/manifest.js';
import { probeBotIR } from '../src/probe.js';
import { buildBotIR } from '../src/resolver.js';
import { getTokenizer } from '../src/tokenizer.js';

describe('CBS partial evaluator', () => {
  it('evaluates #when operators right-to-left matching RisuAI semantics', () => {
    // 1 or (0 and 0) => true (RisuAI right-to-left)
    const r1 = evaluateCbsSubset('{{#when::1::or::0::and::0}}YES{{:else}}NO{{/when}}', {
      toggles: {},
      variables: {},
    });
    expect(r1.text).toBe('YES');

    // Numeric comparison, vis, tis, not
    const r2 = evaluateCbsSubset(
      '{{#when::{{getvar::gold}}::>=::100::and::mode::tis::0}}RICH{{/when}}',
      { toggles: { mode: '0' }, variables: { gold: '150' } },
    );
    expect(r2.text).toBe('RICH');

    const r3 = evaluateCbsSubset('{{#when::not::{{getvar::flag}}}}OFF{{/when}}', {
      toggles: {},
      variables: { flag: '0' },
    });
    expect(r3.text).toBe('OFF');
  });

  it('evaluates seeded roll/random reproducibly and marks unsupported CBS as unevaluated', () => {
    const input = 'Roll={{roll::2d6}} Pick={{random::A::B::C}} Unknown={{custom_tag::1}} <user>';
    const a = evaluateCbsSubset(input, {
      toggles: {},
      variables: {},
      userName: 'Alice',
      rng: createSeededRng(7),
    });
    const b = evaluateCbsSubset(input, {
      toggles: {},
      variables: {},
      userName: 'Alice',
      rng: createSeededRng(7),
    });
    expect(a.text).toBe(b.text);
    expect(a.text).toContain('Unknown={{custom_tag::1}}');
    expect(a.text).toContain('Alice');
    expect(a.unevaluated).toEqual(['{{custom_tag::1}}']);
  });

  it('ignores setvar in lorebook context and supports tempvar/settempvar', () => {
    const vars = { x: '1' };
    const r = evaluateCbsSubset(
      '{{setvar::x::9}}{{settempvar::tmp::ok}}{{getvar::x}}-{{tempvar::tmp}}',
      { toggles: {}, variables: vars },
    );
    expect(vars.x).toBe('1');
    expect(r.text).toBe('1-ok');
  });
});

describe('probe simulator', () => {
  it('distinguishes keyword match with disabled toggle from failed key match', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: test
card:
  name: Test
  toggles: |
    outer=Outer=select=On,Off
    inner=Inner=select=On,Off
folders:
  - id: f1
    name: F1
    toggleWrap: { outer: ["outer::tis::0"] }
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
    folder: f1
`;
    const parsed = parseManifest(manifestRaw);
    const ir = buildBotIR(parsed.manifest!, parsed.lineIndex, {
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'lore/entry.md': `---
id: e1
name: Entry 1
keys: [lantern]
toggle: inner
order: 500
---
@@depth 0
Bright flame inside the lantern.
`,
      },
    });

    const onRes = probeBotIR(ir, {
      messages: [{ role: 'user', content: 'I raise the lantern.' }],
      toggles: { outer: '0', inner: '0' },
      seed: 7,
    });
    expect(onRes.matched).toHaveLength(1);
    expect(onRes.matched[0]!.emptyEvaluatedBody).toBe(false);
    expect(onRes.matched[0]!.evaluatedText).toBe('Bright flame inside the lantern.');
    expect(onRes.matched[0]!.estimatedTokens).toBeGreaterThan(0);
    expect(onRes.matched[0]!.placement).toEqual({ depth: 0 });

    const offRes = probeBotIR(ir, {
      messages: [{ role: 'user', content: 'I raise the lantern.' }],
      toggles: { outer: '0', inner: '1' },
      seed: 7,
    });
    expect(offRes.matched).toHaveLength(1);
    expect(offRes.matched[0]!.emptyEvaluatedBody).toBe(true);
    expect(offRes.matched[0]!.evaluatedText).toBe('');
    expect(offRes.matched[0]!.estimatedTokens).toBe(0);
  });

  it('sorts matched entries by increasing order and breaks ties by export order', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: sort-test
card:
  name: SortTest
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
`;
    const parsed = parseManifest(manifestRaw);
    const ir = buildBotIR(parsed.manifest!, parsed.lineIndex, {
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'lore/01-high.md': `---
id: high
name: High
keys: [go]
order: 800
---
High
`,
        'lore/02-mid-a.md': `---
id: mid-a
name: Mid A
keys: [go]
order: 500
---
Mid A
`,
        'lore/03-mid-b.md': `---
id: mid-b
name: Mid B
keys: [go]
order: 500
---
Mid B
`,
      },
    });

    const res = probeBotIR(ir, {
      messages: [{ role: 'user', content: 'go' }],
    });
    expect(res.matched.map((m) => m.id)).toEqual(['mid-a', 'mid-b', 'high']);
  });

  it('supports exact BPE tokenizers (o200k_base and cl100k_base) alongside approx', () => {
    const sample = '잔향도시: 오버랩 — Hello, world! <|endoftext|>';
    const approx = getTokenizer('approx');
    const o200k = getTokenizer('o200k');
    const cl100k = getTokenizer('cl100k');

    expect(approx.approximate).toBe(true);
    expect(o200k.name).toBe('o200k_base');
    expect(o200k.approximate).toBe(false);
    expect(cl100k.name).toBe('cl100k_base');
    expect(cl100k.approximate).toBe(false);

    expect(o200k.countTokens(sample)).toBeGreaterThan(5);
    expect(cl100k.countTokens(sample)).toBeGreaterThan(5);
    expect(o200k.countTokens('')).toBe(0);
  });
});
