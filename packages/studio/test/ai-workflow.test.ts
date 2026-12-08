import { generateKeyPairSync, createVerify } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildAuthoringSystemPrompt,
  buildLocalCliInvocation,
  buildVertexJwtAssertion,
  callAiProvider,
  computeLineDiff,
  deepMergeJson,
  loadAiStoredConfig,
  parseCliArgString,
  parseProposedEdits,
  resolveVertexEndpointUrl,
  saveAiConfig,
  startStudioServer,
  type RunningStudioServer,
} from '../src/server/index.js';
import {
  listBundledRisuReferences,
  loadSelectedBundledRisuReferences,
} from '../src/server/risuai-spec.js';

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

  it('supports custom system prompts (append/replace/edit-protocol toggle), custom-endpoint, and Vertex AI Service Account JSON', async () => {
    // 1. Custom system prompt modes
    const appended = buildAuthoringSystemPrompt('CTX', {
      customSystemPrompt: '느와르 문체로만 답해.',
      systemPromptMode: 'append',
      includeEditProtocol: true,
    });
    expect(appended).toContain('TOME AI Authoring Assistant');
    expect(appended).toContain('느와르 문체로만 답해.');
    expect(appended).toContain('BUILT-IN RISUAI CORE REFERENCE');
    expect(appended).toContain('@@depth');
    expect(appended).toContain('<<<TOME_EDIT');

    const withoutBuiltInSpec = buildAuthoringSystemPrompt('CTX', {
      includeBuiltInRisuSpec: false,
      includeEditProtocol: true,
    });
    expect(withoutBuiltInSpec).not.toContain('BUILT-IN RISUAI CORE REFERENCE');

    const fullRawWithSpec = buildAuthoringSystemPrompt('CTX', {
      customSystemPrompt: 'HEADER\n{{RISUAI_SPEC}}\nFOOTER',
      systemPromptMode: 'full-raw',
      includeBuiltInRisuSpec: true,
    });
    expect(fullRawWithSpec).toContain('@@depth');
    expect(fullRawWithSpec).toContain('HEADER');
    expect(fullRawWithSpec).toContain('FOOTER');

    // Bundled risu-devkit curated topics (10 pure-syntax reference docs)
    const topics = listBundledRisuReferences();
    expect(topics.length).toBe(10);
    expect(topics.every((t) => t.available && t.approxTokens > 200)).toBe(true);
    const loadedRefs = await loadSelectedBundledRisuReferences(['cbs-quick-ref', 'lorebook', 'invalid-id']);
    expect(loadedRefs.loadedIds).toEqual(['cbs-quick-ref', 'lorebook']);
    expect(loadedRefs.markdown).toContain('[risu-devkit: cbs-quick-ref.md]');
    expect(loadedRefs.markdown).toContain('[risu-devkit: lorebook.md]');
    const withDeepRefs = buildAuthoringSystemPrompt('CTX', {
      bundledRefsMarkdown: loadedRefs.markdown,
    });
    expect(withDeepRefs).toContain('RISU-DEVKIT DEEP REFERENCES');
    expect(withDeepRefs).toContain('[risu-devkit: lorebook.md]');

    const replaced = buildAuthoringSystemPrompt('CTX', {
      customSystemPrompt: 'You are a terse lore editor.',
      systemPromptMode: 'replace',
      includeEditProtocol: false,
    });
    expect(replaced).not.toContain('TOME AI Authoring Assistant');
    expect(replaced).toContain('You are a terse lore editor.');
    expect(replaced).not.toContain('<<<TOME_EDIT');

    const prepended = buildAuthoringSystemPrompt('CTX', {
      customSystemPrompt: 'TOP_RULE',
      systemPromptMode: 'prepend',
    });
    expect(prepended.indexOf('TOP_RULE')).toBeLessThan(
      prepended.indexOf('TOME AI Authoring Assistant'),
    );

    const fullRawWithCtx = buildAuthoringSystemPrompt('MY_WORKSPACE_MD', {
      customSystemPrompt: 'RAW_HEADER\n{{WORKSPACE_CONTEXT}}\nRAW_FOOTER',
      systemPromptMode: 'full-raw',
    });
    expect(fullRawWithCtx).toBe('RAW_HEADER\nMY_WORKSPACE_MD\nRAW_FOOTER');

    const fullRawVerbatim = buildAuthoringSystemPrompt('IGNORED_CTX', {
      customSystemPrompt: 'PURE_RAW_ONLY',
      systemPromptMode: 'full-raw',
    });
    expect(fullRawVerbatim).toBe('PURE_RAW_ONLY');

    // 2. Vertex AI Service Account JSON parsing, masking, RS256 JWT signing & endpoint resolution
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const saJson = JSON.stringify({
      type: 'service_account',
      project_id: 'tome-test-proj',
      private_key_id: 'kid-123',
      private_key: privateKey,
      client_email: 'tome-bot@tome-test-proj.iam.gserviceaccount.com',
      token_uri: 'https://oauth2.googleapis.com/token',
    });

    const pubVertex = await saveAiConfig({
      provider: 'vertex-ai',
      model: 'gemini-2.5-pro',
      vertexLocation: 'global',
      vertexAuthMode: 'service-account',
      vertexServiceAccountJson: saJson,
      customSystemPrompt: '세계관 일관성을 최우선으로 유지하라.',
    });

    // Secret isolation: private_key MUST NOT leak in public config
    expect(pubVertex.hasVertexServiceAccount).toBe(true);
    expect(pubVertex.hasCredentials).toBe(true);
    expect(pubVertex.vertexProjectId).toBe('tome-test-proj');
    expect(pubVertex.vertexClientEmail).toBe('tome-bot@tome-test-proj.iam.gserviceaccount.com');
    expect(JSON.stringify(pubVertex)).not.toContain('PRIVATE KEY');

    const stored = await loadAiStoredConfig();
    const jwt = buildVertexJwtAssertion(stored.vertexServiceAccount!, 1700000000);
    const [hdr, pay, sig] = jwt.split('.');
    expect(hdr && pay && sig).toBeTruthy();
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${hdr}.${pay}`);
    verifier.end();
    expect(verifier.verify(publicKey, Buffer.from(sig!, 'base64url'))).toBe(true);

    expect(resolveVertexEndpointUrl(stored)).toEqual({
      url: 'https://aiplatform.googleapis.com/v1/projects/tome-test-proj/locations/global/publishers/google/models/gemini-2.5-pro:generateContent',
      style: 'gemini',
    });
    expect(
      resolveVertexEndpointUrl({
        ...stored,
        vertexLocation: 'us-east5',
        model: 'claude-sonnet-4@20250514',
      }),
    ).toEqual({
      url: 'https://us-east5-aiplatform.googleapis.com/v1/projects/tome-test-proj/locations/us-east5/publishers/anthropic/models/claude-sonnet-4@20250514:rawPredict',
      style: 'anthropic',
    });

    // 3. Custom Endpoint verbatim URL + custom headers secret isolation + Custom JSON Body deep-merge
    const merged = deepMergeJson(
      { generationConfig: { temperature: 0.4 }, contents: [] },
      JSON.parse(
        '{"generationConfig":{"thinkingConfig":{"thinkingBudget":2048}},"__proto__":{"polluted":true}}',
      ) as Record<string, unknown>,
    );
    expect(merged.generationConfig).toEqual({
      temperature: 0.4,
      thinkingConfig: { thinkingBudget: 2048 },
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    await expect(
      saveAiConfig({
        provider: 'custom-endpoint',
        customBodyJson: '[1, 2, 3]',
      }),
    ).rejects.toThrow(/JSON object/);

    let receivedAuth = '';
    let receivedCustom = '';
    let receivedSystem = '';
    let receivedBody: Record<string, unknown> = {};
    const mockSrv = createHttpServer((req, res) => {
      receivedAuth = String(req.headers.authorization ?? '');
      receivedCustom = String(req.headers['x-gateway-token'] ?? '');
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        receivedBody = body;
        const msgs = body.messages as Array<{ role: string; content: string }> | undefined;
        receivedSystem = msgs?.[0]?.content ?? '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'custom-model-1',
            choices: [{ message: { content: 'Custom OK' } }],
          }),
        );
      });
    });

    await new Promise<void>((r) => mockSrv.listen(0, '127.0.0.1', r));
    try {
      const addr = mockSrv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const pubCustom = await saveAiConfig({
        provider: 'custom-endpoint',
        baseUrl: `http://127.0.0.1:${port}/proxy/my-chat`,
        model: 'custom-model-1',
        apiKey: 'secret-bearer-token',
        customEndpointFormat: 'openai',
        customHeaders: { 'X-Gateway-Token': 'gw-super-secret' },
        customBodyJson: JSON.stringify({
          reasoning_effort: 'high',
          provider: { order: ['Anthropic'] },
        }),
        postHistoryPrompt: 'POST_PHI_GUARDRAIL',
      });
      expect(pubCustom.customHeaderKeys).toEqual(['X-Gateway-Token']);
      expect(pubCustom.customBodyJson).toContain('reasoning_effort');
      expect(pubCustom.postHistoryPrompt).toBe('POST_PHI_GUARDRAIL');
      expect(pubCustom.defaultFullSystemPromptTemplate).toContain('{{WORKSPACE_CONTEXT}}');
      expect(JSON.stringify(pubCustom)).not.toContain('gw-super-secret');

      const storedCustom = await loadAiStoredConfig();
      const res = await callAiProvider(storedCustom, 'MY_CUSTOM_SYS', [
        { role: 'user', content: 'hi' },
      ]);
      expect(res.replyText).toBe('Custom OK');
      expect(receivedAuth).toBe('Bearer secret-bearer-token');
      expect(receivedCustom).toBe('gw-super-secret');
      expect(receivedSystem).toBe('MY_CUSTOM_SYS');
      expect(receivedBody.reasoning_effort).toBe('high');
      expect(receivedBody.provider).toEqual({ order: ['Anthropic'] });
      expect(receivedBody.temperature).toBe(0.4);
      const sentMsgs = receivedBody.messages as Array<{ role: string; content: string }>;
      expect(sentMsgs[sentMsgs.length - 1]).toEqual({
        role: 'system',
        content: 'POST_PHI_GUARDRAIL',
      });
    } finally {
      await new Promise<void>((r) => mockSrv.close(() => r()));
    }
  });

  it('supports local-cli provider presets (agy/claude/codex/gemini) and safe stdin execution', async () => {
    expect(parseCliArgString('--effort high --label "hello world"')).toEqual([
      '--effort',
      'high',
      '--label',
      'hello world',
    ]);

    const pubAgy = await saveAiConfig({
      provider: 'local-cli',
      cliPreset: 'agy',
      cliMode: 'propose-only',
      cliArgs: '--effort high',
    });
    expect(pubAgy.hasCredentials).toBe(true);
    expect(pubAgy.cliCommand).toBe('agy');

    const storedAgy = await loadAiStoredConfig();
    expect(buildLocalCliInvocation(storedAgy)).toEqual({
      command: 'agy',
      args: ['-p', '--output-format', 'text', '--mode', 'plan', '--effort', 'high'],
    });
    expect(
      buildLocalCliInvocation({
        ...storedAgy,
        cliPreset: 'claude',
        cliCommand: 'claude',
        cliMode: 'direct-edit',
        cliArgs: '',
      }),
    ).toEqual({
      command: 'claude',
      args: ['-p', '--output-format', 'text', '--permission-mode', 'acceptEdits'],
    });
    expect(
      buildLocalCliInvocation({
        ...storedAgy,
        cliPreset: 'codex',
        cliCommand: 'codex',
        cliMode: 'propose-only',
        cliArgs: '',
      }),
    ).toEqual({
      command: 'codex',
      args: ['exec', '--sandbox', 'read-only', '-'],
    });
    expect(
      buildLocalCliInvocation({
        ...storedAgy,
        cliPreset: 'gemini',
        cliCommand: 'gemini',
        cliMode: 'propose-only',
        cliArgs: '',
      }),
    ).toEqual({
      command: 'gemini',
      args: ['-p', '', '-o', 'text', '--approval-mode', 'plan'],
    });

    // Live safe spawn using node + temp script as a custom local-cli echoing a TOME_EDIT block
    const scriptDir = await makeTempDir('tome-cli-script-');
    const scriptFile = path.join(scriptDir, 'mock-agent.mjs');
    await writeFile(
      scriptFile,
      `import fs from 'node:fs';
const stdin = fs.readFileSync(0, 'utf8');
console.log('Handled:' + stdin.includes('SYS_MARKER'));
console.log('<<<TOME_EDIT path="bot/Style.css">>>');
console.log('.ok{}');
console.log('<<<END_TOME_EDIT>>>');
`,
      'utf8',
    );
    await saveAiConfig({
      provider: 'local-cli',
      cliPreset: 'custom',
      cliCommand: process.execPath,
      cliArgs: `"${scriptFile}"`,
      cliMode: 'propose-only',
      cliTimeoutSec: 30,
    });
    const storedCustomCli = await loadAiStoredConfig();
    const res = await callAiProvider(storedCustomCli, 'SYS_MARKER', [
      { role: 'user', content: 'update css' },
    ]);
    expect(res.replyText).toContain('Handled:true');
    expect(res.proposedEdits).toEqual([{ path: 'bot/Style.css', content: '.ok{}' }]);
  });
});
