import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compiler.js';
import {
  computeBudgetReport,
  prepareRisuHtmlPreview,
  simulateRegexScripts,
} from '../src/regex-sim.js';
import type { RegexScriptIR } from '../src/types.js';

const origin = { file: 'scripts.yaml', startLine: 1, endLine: 5 };

describe('regex simulator (§7.4)', () => {
  it('reorders by <order N> descending, handles $n and > newline, and evaluates CBS on OUT', () => {
    const scripts: RegexScriptIR[] = [
      {
        comment: 'low order',
        type: 'editdisplay',
        in: 'WORLD',
        out: '<b>{{getvar::target}}</b>',
        flag: 'g<order 1><no_end_nl>',
        ableFlag: true,
        origin,
      },
      {
        comment: 'high order',
        type: 'editdisplay',
        in: 'hello',
        out: 'WORLD$n!',
        flag: 'g<order 10>',
        ableFlag: true,
        origin,
      },
    ];

    const res = simulateRegexScripts(scripts, 'hello', {
      mode: 'editdisplay',
      variables: { target: 'Seoul' },
    });

    expect(res.output).toBe('<b>Seoul</b>\n!');
    expect(res.traces.map((t) => t.comment)).toEqual(['high order', 'low order']);
  });

  it('supports @@move_top, @@move_bottom, and flags @@emo / @@inject as unsimulated', () => {
    const scripts: RegexScriptIR[] = [
      {
        comment: 'move banner top',
        type: 'editdisplay',
        in: '\\[TOP:([^\\]]+)\\]',
        out: '@@move_top <div class="banner">$1</div>',
        flag: 'g<no_end_nl>',
        ableFlag: true,
        origin,
      },
      {
        comment: 'emo trigger',
        type: 'editdisplay',
        in: 'smile',
        out: '@@emo happy',
        flag: 'g',
        ableFlag: true,
        origin,
      },
    ];

    const res = simulateRegexScripts(scripts, 'Body smile [TOP:Alert]', {
      mode: 'editdisplay',
    });

    expect(res.output).toBe('<div class="banner">Alert</div>\nBody smile ');
    expect(res.unsimulated).toContain('@@emo');
  });
});

describe('RisuAI HTML/CSS preview sanitizer (§7.5)', () => {
  it('scopes selectors with .chattext and x-risu-, drops :root/html/body, and strips XSS', () => {
    const bgCss = `<style>
:root { --accent: red; }
body { background: black; }
.hud-box .hud-title.x-risu-active { color: #6ee7b7; }
@media (max-width: 600px) {
  .hud-box { padding: 4px; }
}
</style>`;
    const html = `<div class="hud-box x-risu-active" onclick="alert(1)"><span class="hud-title">OK</span><script>evil()</script></div>`;

    const res = prepareRisuHtmlPreview(html, bgCss);
    expect(res.droppedStyleBlocks).toBe(0);
    expect(res.scopedCss).toContain('.chattext .x-risu-hud-box .x-risu-hud-title.x-risu-active');
    expect(res.scopedCss).toContain('@media (max-width: 600px)');
    expect(res.scopedCss).toContain('.chattext .x-risu-hud-box { padding: 4px; }');
    expect(res.scopedCss).not.toContain(':root');
    expect(res.scopedCss).not.toContain('body');
    expect(res.warnings.length).toBeGreaterThanOrEqual(2);

    expect(res.sanitizedHtml).toContain('class="x-risu-hud-box x-risu-active"');
    expect(res.sanitizedHtml).toContain('class="x-risu-hud-title"');
    expect(res.sanitizedHtml).not.toContain('<script');
    expect(res.sanitizedHtml).not.toContain('onclick');
  });

  it('drops an entire <style> block when it contains a CSS syntax error', () => {
    const brokenBg = `<style>.ok { color: red; } .broken { color: blue</style>`;
    const res = prepareRisuHtmlPreview('<div class="ok">Hi</div>', brokenBg);
    expect(res.droppedStyleBlocks).toBe(1);
    expect(res.scopedCss).toBe('');
    expect(res.warnings.some((w) => w.includes('Dropped <style> block #1'))).toBe(true);
  });

  it('computes per-scenario always-active budget report', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: btest
card:
  name: BTest
  toggles: "extra=Extra=select=On,Off"
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
budget:
  maxTokens: 100
  scenarios:
    - name: extra-on
      toggles: { extra: "0" }
    - name: extra-off
      toggles: { extra: "1" }
`;
    const compiled = compileProject({
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'lore/a.md': `---
id: a
name: Always
alwaysActive: true
toggle: extra
---
This is an always active entry with several words.
`,
      },
    });
    expect(compiled.ir).not.toBeNull();
    const report = computeBudgetReport(compiled.ir!);
    expect(report).toHaveLength(2);
    expect(report[0]!.name).toBe('extra-on');
    expect(report[0]!.totalTokens).toBeGreaterThan(0);
    expect(report[1]!.name).toBe('extra-off');
    expect(report[1]!.totalTokens).toBe(0);
  });
});
