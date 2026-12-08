import { createServer, type Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeterministicZip } from '@tome/core';
import {
  buildNaiGeneratePayload,
  defaultForgeProject,
  expandPromptChunks,
  importSdStudioPresetIntoProject,
  padDigitEdgedWeightGroups,
  resolveNaiImageEndpoint,
  startStudioServer,
  type ForgeProject,
  type NaiAccountStatus,
  type RunningStudioServer,
  type SdStudioImportSummary,
} from '../src/server/index.js';

const tempDirs: string[] = [];
const runningServers: RunningStudioServer[] = [];
const mockServers: Server[] = [];
const origConfigDir = process.env.TOME_CONFIG_DIR;
const origNaiBase = process.env.TOME_NAI_API_BASE;

const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);
const FAKE_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

async function makeTempDir(prefix = 'tome-forge-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startMockNaiServer(): Promise<{
  url: string;
  requests: Array<{ path: string; auth: string; body?: Record<string, unknown> }>;
}> {
  const requests: Array<{ path: string; auth: string; body?: Record<string, unknown> }> = [];
  const srv = createServer(async (req, res) => {
    const auth = req.headers.authorization ?? '';
    if (req.url === '/user/data' && req.method === 'GET') {
      requests.push({ path: '/user/data', auth });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          subscription: {
            active: true,
            tier: 3,
            trainingStepsLeft: {
              fixedTrainingStepsLeft: 10000,
              purchasedTrainingSteps: 250,
            },
            usage: { percent: 82 },
          },
        }),
      );
      return;
    }

    if (req.url === '/ai/generate-image' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      requests.push({ path: '/ai/generate-image', auth, body: parsed });

      const zipBytes = createDeterministicZip([{ name: 'image_0.png', data: FAKE_PNG }]);
      res.writeHead(200, { 'Content-Type': 'application/x-zip-compressed' });
      res.end(Buffer.from(zipBytes));
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  mockServers.push(srv);
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind mock NAI server');
  return { url: `http://127.0.0.1:${addr.port}`, requests };
}

afterEach(async () => {
  if (origConfigDir === undefined) delete process.env.TOME_CONFIG_DIR;
  else process.env.TOME_CONFIG_DIR = origConfigDir;
  if (origNaiBase === undefined) delete process.env.TOME_NAI_API_BASE;
  else process.env.TOME_NAI_API_BASE = origNaiBase;

  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (mockServers.length > 0) {
    await new Promise<void>((resolve) => mockServers.pop()!.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('TOME Asset Forge — NovelAI Client & Payload Builder (ADR-0016)', () => {
  it('pads digit-edged numeric weight groups, expands @Chunks, and enforces loopback-only endpoint override', () => {
    expect(padDigitEdgedWeightGroups('1.5::1girl::, -1::3d::, 0.8::smile::')).toBe(
      '1.5:: 1girl::, -1:: 3d::, 0.8::smile::',
    );
    expect(padDigitEdgedWeightGroups('1.5::tag0::')).toBe('1.5::tag0 ::');

    const expanded = expandPromptChunks('@Style, 1girl, @Lighting', [
      { name: 'Style', content: 'painterly, @Sub' },
      { name: 'Sub', content: 'detailed eyes' },
      { name: 'Lighting', content: 'rim light' },
    ]);
    expect(expanded).toBe('painterly, detailed eyes, 1girl, rim light');

    // Loopback allowed, external host rejected for token safety
    expect(resolveNaiImageEndpoint('http://127.0.0.1:18080')).toBe('http://127.0.0.1:18080');
    expect(resolveNaiImageEndpoint('https://evil.example.com')).toBe('https://image.novelai.net');
  });

  it('builds accurate V5, V5 Medium fixedSettings, and V4.5 Variety+ payloads', () => {
    const v5 = buildNaiGeneratePayload({
      prompt: '1girl, smile',
      negativePrompt: 'extra fingers',
      modelVersion: 'v5',
      width: 832,
      height: 1216,
      steps: 28,
      scale: 5,
      sampler: 'k_euler_ancestral',
      qualityPreset: 'standard',
      ucPreset: 'heavy',
      transparentBackground: true,
      seed: 12345,
    });
    expect(v5.modelId).toBe('nai-diffusion-5-full');
    expect(v5.finalPrompt).toContain('transparent background, 1girl, smile');
    expect(v5.finalPrompt).toContain('very aesthetic, masterpiece, no text');
    expect(v5.body.use_new_shared_trial).toBe(true);
    const v5Params = v5.body.parameters as Record<string, unknown>;
    expect(v5Params.params_version).toBe(4);
    expect(v5Params.tag_hint_transparent_background).toBe(true);

    // V5 Medium locks steps=14, sampler=k_euler_ancestral, omits cfg_rescale, strips custom UC
    const v5Med = buildNaiGeneratePayload({
      prompt: '1girl',
      negativePrompt: 'should be stripped',
      modelVersion: 'v5-medium',
      width: 832,
      height: 1216,
      steps: 40,
      scale: 6,
      sampler: 'k_dpmpp_2m',
      cfgRescale: 0.3,
      seed: 99,
    });
    expect(v5Med.modelId).toBe('nai-diffusion-5-full-medium');
    const medParams = v5Med.body.parameters as Record<string, unknown>;
    expect(medParams.steps).toBe(14);
    expect(medParams.sampler).toBe('k_euler_ancestral');
    expect('cfg_rescale' in medParams).toBe(false);
    expect(v5Med.finalUc).not.toContain('should be stripped');

    // V4.5 Variety+ sets skip_cfg_above_sigma
    const v45 = buildNaiGeneratePayload({
      prompt: '1girl',
      modelVersion: 'v4.5',
      width: 832,
      height: 1216,
      steps: 28,
      scale: 5.5,
      sampler: 'k_euler_ancestral',
      varietyPlus: true,
      seed: 777,
    });
    expect(v45.modelId).toBe('nai-diffusion-4-5-full');
    const v45Params = v45.body.parameters as Record<string, unknown>;
    expect(v45Params.params_version).toBe(3);
    expect(v45Params.skip_cfg_above_sigma).toBeCloseTo(58, 3);
  });

  it('end-to-end: saves token locally, checks Anlas, generates NAI drafts, gitignores drafts, promotes WebP to assets/, and deletes losers', async () => {
    const cfgDir = await makeTempDir('tome-forge-cfg-');
    process.env.TOME_CONFIG_DIR = cfgDir;

    const mock = await startMockNaiServer();
    process.env.TOME_NAI_API_BASE = mock.url;

    const repo = await makeTempDir('tome-forge-repo-');
    await mkdir(path.join(repo, 'lore'), { recursive: true });
    await writeFile(
      path.join(repo, 'bot.yaml'),
      `schemaVersion: 1\nkind: card\nid: forge-bot\ncard: { name: ForgeBot }\nsources:\n  - id: lore\n    files: lore/*.md\n    format: frontmatter\nbuild: { timestamp: "fixed:1735689600" }\n`,
      'utf8',
    );
    await writeFile(
      path.join(repo, 'lore/01.md'),
      `---\nid: hero\nname: Hero\nkeys: [hero]\n---\nHero bio.\n`,
      'utf8',
    );
    execFileSync('git', ['init'], { cwd: repo });

    const srv = await startStudioServer({ targetDir: repo, port: 0, watch: false });
    runningServers.push(srv);

    // 1. Save NAI token strictly into local ~/.tome/image-gen-config.json
    const saveCfgRes = await fetch(`${srv.url}/api/forge/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        naiToken: 'pst-test-secret-token-1234',
        modelVersion: 'v5',
        transparentBackground: true,
      }),
    });
    expect(saveCfgRes.status).toBe(200);
    const saveCfgJson = (await saveCfgRes.json()) as {
      ok: boolean;
      config: { hasToken: boolean; tokenPreview: string; modelVersion: string };
    };
    expect(saveCfgJson.ok).toBe(true);
    expect(saveCfgJson.config.hasToken).toBe(true);
    expect(saveCfgJson.config.tokenPreview).not.toContain('secret');

    // 2. Test token & fetch Anlas / Opus status
    const testRes = await fetch(`${srv.url}/api/forge/test-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const acc = (await testRes.json()) as NaiAccountStatus;
    expect(acc.ok).toBe(true);
    expect(acc.anlas).toBe(10250);
    expect(acc.opusActive).toBe(true);
    expect(acc.opusUsagePercent).toBe(82);

    // 3. Load default project & generate 2 drafts for scene-default
    const proj = (await (await fetch(`${srv.url}/api/forge/project`)).json()) as ForgeProject;
    expect(proj.scenes.length).toBeGreaterThan(0);

    const genRes = await fetch(`${srv.url}/api/forge/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sceneId: 'scene-default',
        prompt: '@Style, 1girl, happy smile',
        count: 2,
        width: 832,
        height: 1216,
      }),
    });
    expect(genRes.status).toBe(200);
    const genJson = (await genRes.json()) as {
      ok: boolean;
      drafts: Array<{ filename: string; sceneId: string; seed: number }>;
      project: ForgeProject;
    };
    expect(genJson.ok).toBe(true);
    expect(genJson.drafts).toHaveLength(2);
    expect(mock.requests.filter((r) => r.path === '/ai/generate-image')).toHaveLength(2);

    // Verify .tome-forge/drafts/ was added to .gitignore
    const gitignore = await readFile(path.join(repo, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.tome-forge/drafts/');

    // 4. Stream draft PNG & reject traversal
    const firstDraft = genJson.drafts[0]!;
    const draftImgRes = await fetch(
      `${srv.url}/api/forge/draft?sceneId=${encodeURIComponent(firstDraft.sceneId)}&file=${encodeURIComponent(firstDraft.filename)}`,
    );
    expect(draftImgRes.status).toBe(200);
    expect(draftImgRes.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await draftImgRes.arrayBuffer())).toEqual(FAKE_PNG);

    const badDraft = await fetch(`${srv.url}/api/forge/draft?sceneId=..&file=bot.yaml`);
    expect(badDraft.status).toBe(404);

    // 5. Promote winning draft with WebP binary & set as main icon
    const promRes = await fetch(
      `${srv.url}/api/forge/promote?sceneId=${encodeURIComponent(firstDraft.sceneId)}&draftFilename=${encodeURIComponent(firstDraft.filename)}&targetFilename=forge_smile.webp&subdir=portraits&setAsIcon=1`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: FAKE_WEBP,
      },
    );
    expect(promRes.status).toBe(200);
    const promJson = (await promRes.json()) as {
      ok: boolean;
      relPath: string;
      state: { status: string };
    };
    expect(promJson.ok).toBe(true);
    expect(promJson.relPath).toBe('assets/portraits/forge_smile.webp');
    expect(promJson.state.status).toBe('valid');

    const botYaml = await readFile(path.join(repo, 'bot.yaml'), 'utf8');
    expect(botYaml).toContain('assets/portraits/forge_smile.webp');

    // 6. Delete losing draft
    const secondDraft = genJson.drafts[1]!;
    const delRes = await fetch(`${srv.url}/api/forge/draft/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ sceneId: secondDraft.sceneId, filename: secondDraft.filename }],
      }),
    });
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as { ok: boolean; deleted: number; project: ForgeProject };
    expect(delJson.deleted).toBe(1);
    expect(delJson.project.scenes[0]!.drafts).toHaveLength(1);

    // 7. Verify AI context bundle includes promoted asset name for lorebook/regex authoring
    const ctxRes = await fetch(`${srv.url}/api/ai-context`);
    expect(ctxRes.status).toBe(200);
    const ctxJson = (await ctxRes.json()) as { markdown: string };
    expect(ctxJson.markdown).toContain('forge_smile');
    expect(ctxJson.markdown).toContain('assets/portraits/forge_smile.webp');

    // 8. Import SDStudio preset JSON via API (presets + library + multi-slot scenes)
    const sdJson = JSON.stringify({
      name: 'Sample80',
      selectedWorkflow: { workflowType: 'SDImageGen', presetName: '1' },
      presets: {
        SDImageGen: [{ name: '1', frontPrompt: '', backPrompt: '', uc: '' }],
        SDImageGenEasy: [
          {
            name: 'easy',
            frontPrompt: '{artist:foo}, painterly',
            backPrompt: 'best quality, very aesthetic',
            uc: 'lowres, bad anatomy',
          },
        ],
      },
      library: {
        '에셋봇 프롬프트조각': {
          name: '에셋봇 프롬프트조각',
          pieces: [{ name: 'eyes', prompt: '' }],
        },
      },
      scenes: {
        'acting coy': {
          name: 'acting coy',
          resolution: 'portrait',
          slots: [
            [
              { prompt: '<에셋봇 프롬프트조각.eyes>, looking at viewer, blush', enabled: true },
              { prompt: 'closed eyes, blush, shy', enabled: true },
            ],
          ],
        },
      },
    });
    const impRes = await fetch(`${srv.url}/api/forge/import-sdstudio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawJson: sdJson, mode: 'replace' }),
    });
    expect(impRes.status).toBe(200);
    const impJson = (await impRes.json()) as {
      ok: boolean;
      summary: SdStudioImportSummary;
      project: ForgeProject;
    };
    expect(impJson.ok).toBe(true);
    expect(impJson.summary.importedScenes).toBe(1);
    expect(impJson.summary.importedChunks).toBe(1);
    expect(impJson.project.globalPositive).toBe('{artist:foo}, painterly');
    expect(impJson.project.globalSuffix).toBe('best quality, very aesthetic');
    expect(impJson.project.globalNegative).toBe('lowres, bad anatomy');
    expect(impJson.project.scenes[0]!.assetName).toBe('acting_coy');
    expect(impJson.project.scenes[0]!.slotVariants).toHaveLength(2);

    // Verify blank <에셋봇 프롬프트조각.eyes> collapses stray leading comma cleanly
    const expandedBlank = expandPromptChunks(
      impJson.project.scenes[0]!.prompt,
      impJson.project.chunks,
    );
    expect(expandedBlank).toBe('looking at viewer, blush');

    // Verify filled <에셋봇 프롬프트조각.eyes> expands cleanly
    const expandedFilled = expandPromptChunks(impJson.project.scenes[0]!.prompt, [
      { name: '에셋봇 프롬프트조각.eyes', content: 'blue eyes, glowing' },
    ]);
    expect(expandedFilled).toBe('blue eyes, glowing, looking at viewer, blush');

    // Pure helper sanity check
    const direct = importSdStudioPresetIntoProject(defaultForgeProject(null), sdJson, {
      mode: 'merge',
    });
    expect(direct.project.scenes.length).toBe(2);
  });
});
