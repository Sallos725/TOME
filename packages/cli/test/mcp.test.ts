import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMcpHandler } from '../src/mcp.js';

const tempDirs: string[] = [];
async function makeTempDir(prefix = 'tome-mcp-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('tome mcp JSON-RPC 2.0 server (ADR-0012)', () => {
  it('handles initialize, tools/list, and all 6 TOME MCP tools cleanly', async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, 'lore'), { recursive: true });
    await mkdir(path.join(root, 'world'), { recursive: true });
    await writeFile(
      path.join(root, 'AGENTS.md'),
      '# Bot Guide\nKeep tone atmospheric.\n',
    );
    await writeFile(
      path.join(root, 'world/00_bible.md'),
      '# World Bible\nCity of mist and lanterns.\n',
    );
    await writeFile(
      path.join(root, 'lore/01-lantern.md'),
      `---
id: lantern
name: Lantern Guild
keys: [lantern, 등불]
order: 500
---
The Lantern Guild watches the fog.
`,
    );
    await writeFile(
      path.join(root, 'scripts.yaml'),
      `- comment: Highlight lantern
  in: "\\\\[LANTERN:(.+?)\\\\]"
  out: "<span class='lit'>$1</span>"
  type: editdisplay
`,
    );
    await writeFile(
      path.join(root, 'bot.yaml'),
      `schemaVersion: 1
kind: card
id: mist-city
card:
  name: Mist City
  description: Foggy streets
sources:
  - id: lore
    files: lore/*.md
    format: frontmatter
scripts:
  - files: scripts.yaml
build:
  timestamp: fixed:1700000000
`,
    );

    const handle = createMcpHandler(root, '0.1.0');

    // 1. initialize
    const initResp = await handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    expect(initResp?.result).toMatchObject({
      protocolVersion: '2025-03-26',
      serverInfo: { name: 'tome', version: '0.1.0' },
    });

    // Notification produces null
    const notifResp = await handle({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(notifResp).toBeNull();

    // 2. tools/list
    const listResp = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (listResp?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((t) => t.name)).toEqual([
      'tome_check',
      'tome_explain',
      'tome_probe',
      'tome_preview_regex',
      'tome_build',
      'tome_get_context',
    ]);

    // 3. tome_check
    const checkResp = await handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'tome_check', arguments: {} },
    });
    const checkBody = JSON.parse(
      (checkResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { ok: boolean; counts: { entries: number } };
    expect(checkBody.ok).toBe(true);
    expect(checkBody.counts.entries).toBe(1);

    // 4. tome_explain
    const explainResp = await handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'tome_explain', arguments: { selector: 'lantern' } },
    });
    const explainBody = JSON.parse(
      (explainResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { ok: boolean; entry: { title: string; order: number } };
    expect(explainBody.ok).toBe(true);
    expect(explainBody.entry.title).toBe('Lantern Guild');
    expect(explainBody.entry.order).toBe(500);

    // 5. tome_probe
    const probeResp = await handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'tome_probe', arguments: { message: '등불을 밝혀라' } },
    });
    const probeBody = JSON.parse(
      (probeResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { matched: Array<{ id: string }> };
    expect(probeBody.matched.map((m) => m.id)).toContain('lantern');

    // 6. tome_preview_regex
    const prevResp = await handle({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'tome_preview_regex', arguments: { text: '[LANTERN:Glow]' } },
    });
    const prevBody = JSON.parse(
      (prevResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { regex: { output: string } };
    expect(prevBody.regex.output.trim()).toBe("<span class='lit'>Glow</span>");

    // 7. tome_build (.charx)
    const buildResp = await handle({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'tome_build', arguments: { includeCharx: true } },
    });
    const buildBody = JSON.parse(
      (buildResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { ok: boolean; written: string[] };
    expect(buildBody.ok).toBe(true);
    expect(buildBody.written.some((p) => p.endsWith('mist-city.charx'))).toBe(true);

    // 8. tome_get_context
    const ctxResp = await handle({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'tome_get_context', arguments: {} },
    });
    const ctxBody = JSON.parse(
      (ctxResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { includedFiles: string[]; markdown: string };
    expect(ctxBody.includedFiles).toEqual(['AGENTS.md', 'world/00_bible.md']);
    expect(ctxBody.markdown).toContain('City of mist and lanterns.');
  });
});
