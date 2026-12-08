import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  compileProject,
  createDeterministicZip,
  decodeRPack,
  decodeRisum,
  deterministicUuidV5,
  encodeRPack,
  encodeRisum,
  importRisuPackageToFiles,
  inspectCharx,
  readZipEntries,
} from '../src/index.js';

const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const FAKE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 9, 8, 7, 6,
]);

describe('M1.5 binary codecs (rpack, risum, deterministic ZIP)', () => {
  it('round-trips all 256 byte values cleanly through rpack', () => {
    const all = new Uint8Array(256);
    for (let i = 0; i < 256; i++) all[i] = i;
    const enc = encodeRPack(all);
    expect(enc).not.toEqual(all);
    const dec = decodeRPack(enc);
    expect(dec).toEqual(all);
  });

  it('round-trips .risum payloads and embedded binary assets deterministically', () => {
    const payload = {
      name: 'Test Mod',
      description: 'Desc',
      id: deterministicUuidV5('test-mod'),
      namespace: 'test_mod',
      lorebook: [],
      regex: [{ comment: 'r1', in: 'foo', out: 'bar', type: 'editdisplay' }],
      assets: [['hero.webp', '', 'webp'] as [string, string, string]],
    };
    const bytes1 = encodeRisum(payload, [FAKE_WEBP]);
    const bytes2 = encodeRisum(payload, [FAKE_WEBP]);
    expect(bytes1).toEqual(bytes2);
    expect(bytes1[0]).toBe(0x6f);
    expect(bytes1[1]).toBe(0x00);
    expect(bytes1[bytes1.length - 1]).toBe(0x00);

    const decoded = decodeRisum(bytes1);
    expect(decoded.type).toBe('risuModule');
    expect(decoded.module.name).toBe('Test Mod');
    expect(decoded.module.namespace).toBe('test_mod');
    expect(decoded.assets).toHaveLength(1);
    expect(decoded.assets[0]).toEqual(FAKE_WEBP);
  });

  it('creates byte-identical deterministic ZIP archives including UTF-8 filenames', () => {
    const entries = [
      { name: 'card.json', data: '{"hello":"세계"}' },
      { name: 'assets/other/image/유나_미소.webp', data: FAKE_WEBP },
    ];
    const z1 = createDeterministicZip(entries, 1700000000);
    const z2 = createDeterministicZip(entries, 1700000000);
    expect(z1).toEqual(z2);

    const parsed = readZipEntries(z1);
    expect([...parsed.keys()]).toEqual(['card.json', 'assets/other/image/유나_미소.webp']);
    expect(parsed.get('assets/other/image/유나_미소.webp')?.data).toEqual(FAKE_WEBP);
  });
});

describe('M1.5 .charx and .module.charx emitters (ADR-0010)', () => {
  it('emits deterministic .charx for kind: card moving scripts/triggers into embedded module.risum', () => {
    const manifestRaw = `schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor City
  description: A misty harbor.
  style:
    files: bot/style.css
scripts:
  - files: bot/scripts.yaml
triggers:
  lua:
    files: bot/trigger.lua
assets:
  icon: assets/portrait.png
  files: assets/imgs/*.webp
build:
  timestamp: fixed:1700000000
outputs:
  charx: true
`;
    const snapshot = {
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'bot/style.css': '.hud { color: #fff; }',
        'bot/scripts.yaml': `- comment: Status strip
  in: "<status>(.*?)</status>"
  out: "<div class='hud'>$1</div>"
  type: editdisplay
`,
        'bot/trigger.lua': 'function onOutput(id) end',
      },
      binaryFiles: {
        'assets/portrait.png': FAKE_PNG,
        'assets/imgs/Yuna Happy.webp': FAKE_WEBP,
      },
    };

    const r1 = compileProject(snapshot, { timestamp: 1700000000 });
    const r2 = compileProject(snapshot, { timestamp: 1700000000 });
    expect(r1.hasErrors).toBe(false);
    expect(r1.artifacts?.map((a) => a.filename)).toEqual([
      'harbor.json',
      'lorebook_export.json',
      'regex_export.json',
      'harbor.charx',
    ]);

    const charx1 = r1.artifacts!.find((a) => a.kind === 'charx')!;
    const charx2 = r2.artifacts!.find((a) => a.kind === 'charx')!;
    expect(charx1.binary).toBe(true);
    expect(charx1.content).toBeInstanceOf(Uint8Array);
    expect(charx1.content).toEqual(charx2.content);

    const inspected = inspectCharx(charx1.content as Uint8Array);
    const data = inspected.card.data as Record<string, unknown>;
    const ext = data.extensions as Record<string, unknown>;
    const risuai = ext.risuai as Record<string, unknown>;

    // customScripts & triggerscript are moved into embedded module.risum (matching RisuAI exportCharacterCard)
    expect(risuai.customScripts).toBeUndefined();
    expect(risuai.triggerscript).toBeUndefined();
    expect(inspected.embeddedModule?.module.regex).toHaveLength(1);
    expect(inspected.embeddedModule?.module.trigger).toHaveLength(1);

    // Assets & x_meta layout
    expect(inspected.assetEntries).toContain('assets/icon/image/main.png');
    expect(inspected.assetEntries).toContain('assets/other/image/Yuna Happy.webp');
    expect(inspected.xMetaEntries).toContain('x_meta/Yuna Happy.json');
    const cardAssets = data.assets as Array<{ type: string; uri: string; name: string; ext: string }>;
    expect(cardAssets).toEqual([
      { type: 'icon', uri: 'embeded://assets/icon/image/main.png', name: 'main', ext: 'png' },
      {
        type: 'x-risu-asset',
        uri: 'embeded://assets/other/image/Yuna Happy.webp',
        name: 'Yuna Happy',
        ext: 'webp',
      },
    ]);
  });

  it('emits .module.charx by default for kind: module and optional legacy .risum', () => {
    const manifestRaw = `schemaVersion: 1
kind: module
id: daniel-assets
module:
  name: Daniel Asset Module
  description: Shared character emotion pack
  namespace: Daniel
  lowLevelAccess: false
  hideIcon: true
  toggles: "show_img=Show Emotion Image"
  backgroundEmbedding: "<style>.emo{border-radius:8px}</style>"
sources:
  - id: lore
    files: lore/*.md
    format: frontmatter
scripts:
  - files: scripts.yaml
assets:
  files: assets/*.webp
outputs:
  risum: true
build:
  timestamp: fixed:1700000000
`;
    const snapshot = {
      manifestPath: 'bot.yaml',
      manifestRaw,
      files: {
        'lore/guide.md': `---
title: Emotion Guide
keys: [daniel]
order: 100
---
Use {{img::Daniel angry}} when Daniel is angry.
`,
        'scripts.yaml': `- comment: Wrap emo
  in: "\\\\[emo:(.+?)\\\\]"
  out: "<img src='{{raw::$1}}'>"
  type: editdisplay
`,
      },
      binaryFiles: {
        'assets/Daniel angry.webp': FAKE_WEBP,
      },
    };

    const res = compileProject(snapshot, { timestamp: 1700000000 });
    expect(res.hasErrors).toBe(false);
    expect(res.artifacts?.map((a) => a.filename)).toEqual([
      'daniel-assets.module.charx',
      'daniel-assets.risum',
    ]);

    const modCharx = res.artifacts!.find((a) => a.kind === 'module-charx')!;
    const inspected = inspectCharx(modCharx.content as Uint8Array);
    const data = inspected.card.data as Record<string, unknown>;
    const ext = data.extensions as Record<string, unknown>;
    const risuai = ext.risuai as Record<string, unknown>;

    expect(data.name).toBe('Daniel Asset Module');
    expect(data.creator_notes).toBe('Shared character emotion pack');
    expect(ext.moduleNoneImage).toBe(true);
    expect(risuai.moduleNamespace).toBe('Daniel');
    expect(risuai.hideChatIcon).toBe(true);
    expect(risuai.lowLevelAccess).toBe(false);
    expect(risuai.toggles).toBe('show_img=Show Emotion Image');
    expect(risuai.backgroundHTML).toBe('<style>.emo{border-radius:8px}</style>');
    expect(inspected.embeddedModule?.module.lorebook).toHaveLength(1);
    expect(inspected.embeddedModule?.module.regex).toHaveLength(1);
    expect(inspected.assetEntries).toEqual(['assets/other/image/Daniel angry.webp']);

    const legacyRisum = res.artifacts!.find((a) => a.kind === 'risum')!;
    const decodedRisum = decodeRisum(legacyRisum.content as Uint8Array);
    expect(decodedRisum.module.name).toBe('Daniel Asset Module');
    expect(decodedRisum.module.namespace).toBe('Daniel');
    expect(decodedRisum.module.assets).toEqual([['Daniel angry', '', 'webp']]);
    expect(decodedRisum.assets).toHaveLength(1);
    expect(decodedRisum.assets[0]).toEqual(FAKE_WEBP);
  });

  it('reads and imports DEFLATE (method 8) Korean .charx archives emitted by RisuAI/fflate', () => {
    const cardJson = JSON.stringify({
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: '테스트 카드',
        description: '한국어 설명 테스트',
        first_mes: '안녕하세요, {{user}}.',
        alternate_greetings: [],
        tags: ['한국어', '테스트'],
        assets: [
          {
            type: 'icon',
            uri: 'embeded://assets/icon/image/main.png',
            name: 'main',
            ext: 'png',
          },
        ],
        character_book: {
          entries: [
            {
              keys: ['테스트'],
              content: '@@depth 0\n핵심 설정 본문입니다.',
              enabled: true,
              insertion_order: 500,
              constant: false,
              comment: '테스트 프로필',
            },
          ],
        },
        extensions: { risuai: {} },
      },
    });

    for (const level of [0, 6] as const) {
      const zipped = zipSync(
        {
          'card.json': [strToU8(cardJson), { level }],
          'assets/icon/image/main.png': [FAKE_PNG, { level }],
        },
        { level },
      );

      const entries = readZipEntries(zipped);
      expect(entries.get('card.json')?.compressionMethod).toBe(level === 0 ? 0 : 8);

      const inspected = inspectCharx(zipped);
      expect((inspected.card.data as Record<string, unknown>).name).toBe('테스트 카드');

      const imported = importRisuPackageToFiles({
        filename: '테스트카드.charx',
        bytes: zipped,
      });
      expect(imported.kind).toBe('card');
      expect(imported.name).toBe('테스트 카드');
      expect(imported.summary.entries).toBe(1);
      expect(imported.summary.greetings).toBe(1);
      expect(imported.summary.assets).toBe(1);

      const check = compileProject({
        manifestPath: 'bot.yaml',
        manifestRaw: imported.textFiles['bot.yaml']!,
        files: imported.textFiles,
        binaryFiles: imported.binaryFiles,
      });
      expect(check.hasErrors).toBe(false);
    }
  });
});
