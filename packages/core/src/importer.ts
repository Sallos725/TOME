import { stringify as stringifyYaml } from 'yaml';
import { decodeRisum, RISUM_MAGIC } from './risum.js';
import { readZipEntries } from './zip.js';

const UTF8_DECODER = new TextDecoder('utf-8');

export interface GeneratedProjectFiles {
  kind: 'card' | 'module';
  id: string;
  name: string;
  textFiles: Record<string, string>;
  binaryFiles: Record<string, Uint8Array>;
  summary: {
    folders: number;
    entries: number;
    greetings: number;
    regexScripts: number;
    triggers: number;
    assets: number;
  };
}

export interface StarterProjectOptions {
  id: string;
  name: string;
  kind?: 'card' | 'module';
  namespace?: string;
}

function slugifyId(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9가-힣_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function slugifyAsciiId(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function generateStarterProjectFiles(opts: StarterProjectOptions): GeneratedProjectFiles {
  const kind = opts.kind ?? 'card';
  const id = slugifyAsciiId(opts.id, kind === 'module' ? 'my-module' : 'my-bot');
  const name = opts.name.trim() || id;
  const ns = opts.namespace?.trim() || id.replace(/-/g, '_');

  const agentsMd = `# AGENTS.md — ${name}

이 저장소는 TOME (Docs-as-Code) 기반 RisuAI ${kind === 'module' ? '모듈' : '캐릭터 카드'} 프로젝트입니다.

## 작업 규칙
- 모든 로어북·정규식·스타일 변경 후 \`tome check\`로 0 에러를 확인하세요.
- 주요 세계관·시스템 결정은 \`docs/adr/NNNN-title.md\`에 기록하세요.
- RisuAI 정규식은 단수형 \`flag\` 필드를 사용하고, 로어북 데코레이터(\`@@\`)는 본문 최상단에 배치하세요.
`;

  const skillsMd = `# skills.md — ${name} RisuAI 제작 체크리스트

- **로어북 데코레이터**: \`@@depth N\`, \`@@role system|user|assistant\`, \`@@dont_activate\`, \`@@exclude_keys\` 등은 로어북 본문 최상단에 배치합니다.
- **CBS**: \`{{#when::...}}...{{/when}}\` 짝을 맞추며, \`{{setvar}}\`은 메시지 본문에서만 실행됩니다(정규식 \`out\` 미동작).
- **정규식**: \`flag\`(단수형) 및 JS \`RegExp\` 문법(\`editdisplay\`/\`editoutput\`/\`editinput\`/\`editprocess\`/\`edittrans\`)을 사용합니다.
- **토글 & 기본변수**: 토글 그룹은 \`=그룹이름=group\` ... \`==groupEnd\`, 기본변수는 \`키=값\` 형식을 따릅니다.
- **용어**: 한국어 카드/UI에서는 "자캐" 대신 **"페소"** / **"페르소나"**를 사용합니다.
`;

  if (kind === 'module') {
    const manifestObj = {
      schemaVersion: 1,
      kind: 'module',
      id,
      module: {
        name,
        description: `${name} RisuAI 모듈`,
        namespace: ns,
        lowLevelAccess: false,
        hideIcon: false,
        toggles: { file: 'bot/Toggles.md' },
        style: { files: ['bot/Style.css'], minify: 'none' },
      },
      folders: [{ id: 'core', name: 'Core Rules' }],
      sources: [
        {
          id: 'lore',
          files: 'bot/lorebook/*.md',
          format: 'frontmatter',
          folder: 'core',
        },
      ],
      scripts: [{ files: 'bot/scripts/*.yaml' }],
      build: { timestamp: 'fixed:1700000000' },
    };

    return {
      kind: 'module',
      id,
      name,
      textFiles: {
        'bot.yaml': stringifyYaml(manifestObj, { lineWidth: 0 }),
        'AGENTS.md': agentsMd,
        'skills.md': skillsMd,
        'bot/Toggles.md': `enable_${ns}=모듈 기능 활성화\n`,
        'bot/Style.css': `.${ns}-panel {\n  border-radius: 8px;\n  padding: 10px;\n}\n`,
        'bot/lorebook/01-system.md': `---\nid: ${ns}-rule\nname: 기본 시스템 지침\nkeys: [${ns}]\norder: 100\nalwaysActive: true\n---\n이 모듈의 핵심 동작 지침을 여기에 작성하세요.\n`,
        'bot/scripts/01-regex.yaml': `- comment: Sample Display Formatter\n  in: "\\\\[TAG:(.+?)\\\\]"\n  out: "<span class='${ns}-panel'>$1</span>"\n  type: editdisplay\n`,
      },
      binaryFiles: {},
      summary: { folders: 1, entries: 1, greetings: 0, regexScripts: 1, triggers: 0, assets: 0 },
    };
  }

  const manifestObj = {
    schemaVersion: 1,
    kind: 'card',
    id,
    card: {
      name,
      version: '1.0.0',
      description: { file: 'bot/Main_Description.md' },
      greetings: { files: 'bot/first_messages/*.md' },
      toggles: { file: 'bot/Toggles.md' },
      style: { files: ['bot/Style.css'], minify: 'none' },
    },
    folders: [{ id: 'world', name: 'World & Characters' }],
    sources: [
      {
        id: 'lore',
        files: 'bot/lorebook/*.md',
        format: 'frontmatter',
        folder: 'world',
      },
    ],
    scripts: [{ files: 'bot/scripts/*.yaml' }],
    build: { timestamp: 'fixed:1700000000' },
  };

  return {
    kind: 'card',
    id,
    name,
    textFiles: {
      'bot.yaml': stringifyYaml(manifestObj, { lineWidth: 0 }),
      'AGENTS.md': agentsMd,
      'skills.md': skillsMd,
      'world/00_World_Bible.md': `# ${name} — 세계관 설정집 (SSOT)\n\n핵심 설정과 등장인물 개요를 여기에 정리하세요.\n`,
      'bot/Main_Description.md': `# ${name}\n\n캐릭터/세계관 메인 설명을 작성하세요.\n`,
      'bot/first_messages/01.md': `안녕하세요, {{user}}. ${name}에 오신 것을 환영합니다.\n`,
      'bot/Toggles.md': `hud_enabled=상태창 표시\n`,
      'bot/Style.css': `.tome-hud {\n  padding: 10px 12px;\n  border-radius: 8px;\n}\n`,
      'bot/lorebook/01-intro.md': `---\nid: intro\nname: 기본 세계관 소개\nkeys: [${name}]\norder: 500\nalwaysActive: true\n---\n핵심 세계관 로어북 엔트리입니다.\n`,
      'bot/scripts/01-regex.yaml': `- comment: Status HUD\n  in: "<status>([\\\\s\\\\S]*?)</status>"\n  out: "<div class='tome-hud'>$1</div>"\n  type: editdisplay\n`,
    },
    binaryFiles: {},
    summary: { folders: 1, entries: 1, greetings: 1, regexScripts: 1, triggers: 0, assets: 0 },
  };
}

interface NormalizedLoreEntry {
  title: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  order: number;
  alwaysActive: boolean;
  useRegex: boolean;
  caseSensitive: boolean;
  content: string;
  folderRef?: string;
  isFolder: boolean;
}

function normalizeV3Entries(rawEntries: unknown[]): NormalizedLoreEntry[] {
  const out: NormalizedLoreEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const mode = String(e.mode ?? 'normal');
    const keysArr = Array.isArray(e.keys)
      ? e.keys.map((k) => String(k).trim()).filter(Boolean)
      : typeof e.key === 'string'
        ? e.key.split(',').map((k) => k.trim()).filter(Boolean)
        : [];
    const secKeysArr = Array.isArray(e.secondary_keys)
      ? e.secondary_keys.map((k) => String(k).trim()).filter(Boolean)
      : typeof e.secondkey === 'string'
        ? e.secondkey.split(',').map((k) => k.trim()).filter(Boolean)
        : [];
    const ext = (e.extensions ?? e.extentions ?? {}) as Record<string, unknown>;
    const orderNum =
      typeof e.insertion_order === 'number'
        ? Math.round(e.insertion_order)
        : typeof e.insertorder === 'number'
          ? Math.round(e.insertorder)
          : 100;

    out.push({
      title: String(e.comment ?? e.name ?? 'Untitled').trim() || 'Untitled',
      keys: keysArr,
      secondaryKeys: secKeysArr,
      selective: Boolean(e.selective),
      order: orderNum,
      alwaysActive: Boolean(e.constant ?? e.alwaysActive),
      useRegex: Boolean(e.use_regex ?? e.useRegex),
      caseSensitive: Boolean(e.case_sensitive ?? ext.risu_case_sensitive),
      content: typeof e.content === 'string' ? e.content : '',
      folderRef: typeof e.folder === 'string' ? e.folder : undefined,
      isFolder: mode === 'folder',
    });
  }
  return out;
}

function stripSingleStyleWrapper(bgHtml: string): { isPlainCss: boolean; text: string } {
  const trimmed = bgHtml.trim();
  const match = trimmed.match(/^<style[^>]*>([\s\S]*?)<\/style>$/i);
  if (match) {
    return { isPlainCss: true, text: match[1]!.trim() };
  }
  return { isPlainCss: false, text: trimmed };
}

export interface ImportRisuInput {
  filename: string;
  bytes: Uint8Array;
  idOverride?: string;
}

/**
 * Pure reverse-importer (ADR-0001, ADR-0013):
 * Converts a RisuAI .charx, .module.charx, .risum, or CCv3 .json into a clean
 * Git-native TOME project file tree ready for `tome check` and `tome build`.
 */
export function importRisuPackageToFiles(input: ImportRisuInput): GeneratedProjectFiles {
  const lowerName = input.filename.toLowerCase();
  const isZip =
    input.bytes.length >= 4 &&
    input.bytes[0] === 0x50 &&
    input.bytes[1] === 0x4b &&
    input.bytes[2] === 0x03 &&
    input.bytes[3] === 0x04;
  const isRisum =
    !isZip &&
    input.bytes.length >= 2 &&
    input.bytes[0] === RISUM_MAGIC &&
    input.bytes[1] === 0x00;

  let kind: 'card' | 'module' =
    lowerName.endsWith('.module.charx') || lowerName.endsWith('.risum') || isRisum
      ? 'module'
      : 'card';

  let name = 'Imported Project';
  let nickname = '';
  let version = '';
  let creator = '';
  let tags: string[] = [];
  let description = '';
  let creatorNotes = '';
  let systemPrompt = '';
  let postHistoryInstructions = '';
  let personality = '';
  let scenario = '';
  let exampleMessages = '';
  let greetings: string[] = [];
  let togglesRaw = '';
  let defaultVariablesRaw = '';
  let backgroundHtml = '';
  let namespace = '';
  let lowLevelAccess = false;
  let hideIcon = false;
  let rawLoreEntries: unknown[] = [];
  let customScripts: Array<Record<string, unknown>> = [];
  let triggers: Array<Record<string, unknown>> = [];
  const extractedBinaryAssets: Array<{ kind: 'icon' | 'asset'; filename: string; bytes: Uint8Array }> = [];

  if (isRisum) {
    const decoded = decodeRisum(input.bytes);
    const mod = decoded.module;
    kind = 'module';
    name = mod.name || 'Imported Module';
    creatorNotes = mod.description || '';
    namespace = mod.namespace || '';
    lowLevelAccess = Boolean(mod.lowLevelAccess);
    hideIcon = Boolean(mod.hideIcon);
    backgroundHtml = mod.backgroundEmbedding || '';
    togglesRaw = mod.customModuleToggle || '';
    rawLoreEntries = Array.isArray(mod.lorebook) ? mod.lorebook : [];
    customScripts = Array.isArray(mod.regex) ? mod.regex : [];
    triggers = Array.isArray(mod.trigger) ? mod.trigger : [];
    const assetTuples = Array.isArray(mod.assets) ? mod.assets : [];
    for (let i = 0; i < decoded.assets.length; i++) {
      const tuple = assetTuples[i];
      const ext = tuple?.[2] || 'png';
      const base = sanitizeFilename(tuple?.[0] || `asset_${i}`, `asset_${i}`);
      const fname = base.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? base : `${base}.${ext}`;
      extractedBinaryAssets.push({ kind: 'asset', filename: fname, bytes: decoded.assets[i]! });
    }
  } else {
    let cardObj: Record<string, unknown>;
    let zipMap: Map<string, { data: Uint8Array }> | null = null;

    if (isZip) {
      zipMap = readZipEntries(input.bytes);
      const cardEntry = zipMap.get('card.json');
      if (!cardEntry) {
        throw new Error('Invalid .charx archive: missing card.json');
      }
      cardObj = JSON.parse(UTF8_DECODER.decode(cardEntry.data)) as Record<string, unknown>;
    } else {
      cardObj = JSON.parse(UTF8_DECODER.decode(input.bytes)) as Record<string, unknown>;
    }

    const data = ((cardObj.data as Record<string, unknown>) ?? cardObj) as Record<string, unknown>;
    const ext = (data.extensions as Record<string, unknown>) ?? {};
    const risuai = (ext.risuai as Record<string, unknown>) ?? {};

    if (ext.moduleNoneImage === true || (typeof risuai.moduleNamespace === 'string' && risuai.moduleNamespace.trim())) {
      kind = 'module';
    }

    name = String(data.name ?? 'Imported Bot').trim() || 'Imported Bot';
    nickname = typeof data.nickname === 'string' ? data.nickname : '';
    version = typeof data.character_version === 'string' ? data.character_version : '';
    creator = typeof data.creator === 'string' ? data.creator : '';
    tags = Array.isArray(data.tags) ? data.tags.map(String) : [];
    description = typeof data.description === 'string' ? data.description : '';
    creatorNotes = typeof data.creator_notes === 'string' ? data.creator_notes : '';
    systemPrompt = typeof data.system_prompt === 'string' ? data.system_prompt : '';
    postHistoryInstructions =
      typeof data.post_history_instructions === 'string' ? data.post_history_instructions : '';
    personality = typeof data.personality === 'string' ? data.personality : '';
    scenario = typeof data.scenario === 'string' ? data.scenario : '';
    exampleMessages = typeof data.mes_example === 'string' ? data.mes_example : '';

    const firstMes = typeof data.first_mes === 'string' ? data.first_mes : '';
    const altGreetings = Array.isArray(data.alternate_greetings)
      ? data.alternate_greetings.map(String)
      : [];
    if (firstMes || altGreetings.length > 0) {
      greetings = [firstMes, ...altGreetings];
    }

    togglesRaw = typeof risuai.toggles === 'string' ? risuai.toggles : '';
    defaultVariablesRaw = typeof risuai.defaultVariables === 'string' ? risuai.defaultVariables : '';
    backgroundHtml = typeof risuai.backgroundHTML === 'string' ? risuai.backgroundHTML : '';
    namespace = typeof risuai.moduleNamespace === 'string' ? risuai.moduleNamespace : '';
    lowLevelAccess = Boolean(risuai.lowLevelAccess);
    hideIcon = Boolean(risuai.hideChatIcon);

    const charBook = data.character_book as { entries?: unknown[] } | undefined;
    rawLoreEntries = Array.isArray(charBook?.entries) ? charBook.entries : [];
    customScripts = Array.isArray(risuai.customScripts)
      ? (risuai.customScripts as Array<Record<string, unknown>>)
      : [];
    triggers = Array.isArray(risuai.triggerscript)
      ? (risuai.triggerscript as Array<Record<string, unknown>>)
      : [];

    // Extract embedded module.risum (carries customScripts, triggerscript, and/or lorebook in .charx)
    const modEntry = zipMap?.get('module.risum');
    if (modEntry) {
      const decodedMod = decodeRisum(modEntry.data);
      if (customScripts.length === 0 && Array.isArray(decodedMod.module.regex)) {
        customScripts = decodedMod.module.regex;
      }
      if (triggers.length === 0 && Array.isArray(decodedMod.module.trigger)) {
        triggers = decodedMod.module.trigger;
      }
      if (rawLoreEntries.length === 0 && Array.isArray(decodedMod.module.lorebook)) {
        rawLoreEntries = decodedMod.module.lorebook;
      }
    }

    // Extract binary assets from ZIP using data.assets[] metadata
    if (zipMap && Array.isArray(data.assets)) {
      const usedNames = new Set<string>();
      for (let i = 0; i < data.assets.length; i++) {
        const asset = data.assets[i] as {
          type?: string;
          uri?: string;
          name?: string;
          ext?: string;
        };
        if (!asset?.uri?.startsWith('embeded://')) continue;
        const zipKey = asset.uri.slice('embeded://'.length);
        const found = zipMap.get(zipKey);
        if (!found) continue;
        const extName = (asset.ext || zipKey.split('.').pop() || 'png').toLowerCase();
        if (asset.type === 'icon') {
          extractedBinaryAssets.push({
            kind: 'icon',
            filename: `icon.${extName}`,
            bytes: found.data,
          });
        } else {
          const base = sanitizeFilename(asset.name || `asset_${i}`, `asset_${i}`);
          let candidate = base.toLowerCase().endsWith(`.${extName}`) ? base : `${base}.${extName}`;
          let n = 1;
          while (usedNames.has(candidate)) {
            candidate = `${base}_${n++}.${extName}`;
          }
          usedNames.add(candidate);
          extractedBinaryAssets.push({
            kind: 'asset',
            filename: candidate,
            bytes: found.data,
          });
        }
      }
    }
  }

  const id = slugifyAsciiId(
    input.idOverride || name,
    kind === 'module' ? 'imported-module' : 'imported-bot',
  );

  const textFiles: Record<string, string> = {};
  const binaryFiles: Record<string, Uint8Array> = {};

  // Build folders & lorebook frontmatter files
  const normalizedEntries = normalizeV3Entries(rawLoreEntries);
  const foldersSpec: Array<{ id: string; name: string; key: string }> = [];
  const folderRefToId = new Map<string, string>();
  const usedFolderIds = new Set<string>();

  for (const item of normalizedEntries) {
    if (!item.isFolder) continue;
    const rawRef = item.keys[0] ?? '';
    const keyPart = rawRef.startsWith('\uf000folder:')
      ? rawRef.slice('\uf000folder:'.length)
      : slugifyAsciiId(item.title, `folder-${foldersSpec.length + 1}`);
    let fid = slugifyAsciiId(item.title, `folder-${foldersSpec.length + 1}`);
    let n = 1;
    while (usedFolderIds.has(fid)) {
      fid = `${fid}-${n++}`;
    }
    usedFolderIds.add(fid);
    foldersSpec.push({ id: fid, name: item.title, key: keyPart });
    if (rawRef) folderRefToId.set(rawRef, fid);
  }

  const normalEntries = normalizedEntries.filter((e) => !e.isFolder);
  const usedEntryIds = new Set<string>();
  let entryCount = 0;

  for (let i = 0; i < normalEntries.length; i++) {
    const e = normalEntries[i]!;
    entryCount++;
    const idxStr = String(entryCount).padStart(3, '0');
    const baseId = slugifyId(e.title, `entry-${idxStr}`);
    let entryId = baseId;
    let dup = 1;
    while (usedEntryIds.has(entryId)) {
      entryId = `${baseId}-${dup++}`;
    }
    usedEntryIds.add(entryId);

    const fm: Record<string, unknown> = {
      id: entryId,
      name: e.title,
      keys: e.keys,
      order: e.order,
    };
    if (e.alwaysActive) fm.alwaysActive = true;
    if (e.selective) fm.selective = true;
    if (e.secondaryKeys.length > 0) fm.secondaryKeys = e.secondaryKeys;
    if (e.useRegex) fm.useRegex = true;
    if (e.caseSensitive) fm.caseSensitive = true;
    if (e.folderRef && folderRefToId.has(e.folderRef)) {
      fm.folder = folderRefToId.get(e.folderRef);
    }

    const filename = `bot/lorebook/${idxStr}-${sanitizeFilename(e.title, `entry_${idxStr}`)}.md`;
    textFiles[filename] = `---\n${stringifyYaml(fm, { lineWidth: 0 }).trimEnd()}\n---\n${e.content}\n`;
  }

  // Greetings
  for (let i = 0; i < greetings.length; i++) {
    const num = String(i + 1).padStart(2, '0');
    textFiles[`bot/first_messages/${num}.md`] = greetings[i]!;
  }

  // Style / Background HTML
  let styleRel: string | undefined;
  let bgEmbRel: string | undefined;
  if (backgroundHtml.trim()) {
    const parsedBg = stripSingleStyleWrapper(backgroundHtml);
    if (parsedBg.isPlainCss) {
      styleRel = 'bot/Style.css';
      textFiles[styleRel] = `${parsedBg.text}\n`;
    } else if (kind === 'module') {
      bgEmbRel = 'bot/Background_Embedding.html';
      textFiles[bgEmbRel] = backgroundHtml;
    } else {
      styleRel = 'bot/Style.css';
      textFiles[styleRel] = backgroundHtml;
    }
  }

  // Toggles
  if (togglesRaw.trim()) {
    textFiles['bot/Toggles.md'] = `${togglesRaw.trimEnd()}\n`;
  }

  // Regex scripts
  if (customScripts.length > 0) {
    const cleanedScripts = customScripts.map((sc) => {
      const obj: Record<string, unknown> = {
        comment: typeof sc.comment === 'string' ? sc.comment : '',
        in: typeof sc.in === 'string' ? sc.in : '',
        out: typeof sc.out === 'string' ? sc.out : '',
        type: typeof sc.type === 'string' ? sc.type : 'editdisplay',
      };
      if (typeof sc.flag === 'string') obj.flag = sc.flag;
      if (typeof sc.ableFlag === 'boolean') obj.ableFlag = sc.ableFlag;
      return obj;
    });
    textFiles['bot/scripts/01-regex.yaml'] = stringifyYaml(cleanedScripts, { lineWidth: 0 });
  }

  // Triggers (Lua or V2 JSON)
  let triggersManifest: Record<string, unknown> | undefined;
  if (triggers.length > 0) {
    const firstEff = Array.isArray(triggers[0]?.effect)
      ? (triggers[0]!.effect as Array<Record<string, unknown>>)[0]
      : undefined;
    if (firstEff?.type === 'triggerlua' && typeof firstEff.code === 'string') {
      textFiles['bot/triggers/main.lua'] = firstEff.code;
      triggersManifest = { lua: { files: 'bot/triggers/main.lua' } };
    } else {
      textFiles['bot/triggers/v2.json'] = JSON.stringify(triggers, null, 2);
      triggersManifest = { v2: { file: 'bot/triggers/v2.json' } };
    }
  }

  // Binary assets
  let iconRel: string | undefined;
  let otherAssetCount = 0;
  for (const a of extractedBinaryAssets) {
    if (a.kind === 'icon') {
      iconRel = `assets/${a.filename}`;
      binaryFiles[iconRel] = a.bytes;
    } else {
      otherAssetCount++;
      binaryFiles[`assets/other/${a.filename}`] = a.bytes;
    }
  }

  // Build manifest
  const manifestObj: Record<string, unknown> = {
    schemaVersion: 1,
    kind,
    id,
  };

  if (kind === 'module') {
    const modSpec: Record<string, unknown> = {
      name,
      ...(namespace ? { namespace } : {}),
      lowLevelAccess,
      hideIcon,
    };
    if (creatorNotes.trim()) {
      textFiles['bot/Description.md'] = creatorNotes;
      modSpec.description = { file: 'bot/Description.md' };
    }
    if (togglesRaw.trim()) modSpec.toggles = { file: 'bot/Toggles.md' };
    if (styleRel) modSpec.style = { files: [styleRel], minify: 'none' };
    if (bgEmbRel) modSpec.backgroundEmbedding = { file: bgEmbRel };
    manifestObj.module = modSpec;
  } else {
    const cardSpec: Record<string, unknown> = { name };
    if (nickname) cardSpec.nickname = nickname;
    if (version) cardSpec.version = version;
    if (creator) cardSpec.creator = creator;
    if (tags.length > 0) cardSpec.tags = tags;
    if (description.trim()) {
      textFiles['bot/Main_Description.md'] = description;
      cardSpec.description = { file: 'bot/Main_Description.md' };
    }
    if (creatorNotes.trim()) {
      textFiles['bot/Creator_Notes.md'] = creatorNotes;
      cardSpec.creatorNotes = { file: 'bot/Creator_Notes.md' };
    }
    if (greetings.length > 0) {
      cardSpec.greetings = { files: 'bot/first_messages/*.md' };
    }
    if (togglesRaw.trim()) cardSpec.toggles = { file: 'bot/Toggles.md' };
    if (styleRel) cardSpec.style = { files: [styleRel], minify: 'none' };
    if (defaultVariablesRaw.trim()) {
      textFiles['bot/Default_Variables.txt'] = defaultVariablesRaw;
      cardSpec.defaultVariables = { file: 'bot/Default_Variables.txt' };
    }
    if (systemPrompt.trim()) {
      textFiles['bot/System_Prompt.md'] = systemPrompt;
      cardSpec.systemPrompt = { file: 'bot/System_Prompt.md' };
    }
    if (postHistoryInstructions.trim()) {
      textFiles['bot/Post_History.md'] = postHistoryInstructions;
      cardSpec.postHistoryInstructions = { file: 'bot/Post_History.md' };
    }
    if (personality.trim()) cardSpec.personality = personality;
    if (scenario.trim()) cardSpec.scenario = scenario;
    if (exampleMessages.trim()) cardSpec.exampleMessages = exampleMessages;
    manifestObj.card = cardSpec;
  }

  if (iconRel || otherAssetCount > 0) {
    manifestObj.assets = {
      ...(iconRel ? { icon: iconRel } : {}),
      ...(otherAssetCount > 0 ? { files: 'assets/other/*' } : {}),
    };
  }
  if (foldersSpec.length > 0) {
    manifestObj.folders = foldersSpec;
  }
  if (entryCount > 0) {
    manifestObj.sources = [
      {
        id: 'lorebook',
        files: 'bot/lorebook/*.md',
        format: 'frontmatter',
      },
    ];
  }
  if (customScripts.length > 0) {
    manifestObj.scripts = [{ files: 'bot/scripts/*.yaml' }];
  }
  if (triggersManifest) {
    manifestObj.triggers = triggersManifest;
  }
  manifestObj.build = { timestamp: 'fixed:1700000000' };

  textFiles['bot.yaml'] = stringifyYaml(manifestObj, { lineWidth: 0 });
  textFiles['AGENTS.md'] = `# AGENTS.md — ${name}\n\n\`${input.filename}\`에서 TOME으로 임포트된 Git-native RisuAI 프로젝트입니다.\n\n- 편집 후 \`tome check\`로 정적 검증하세요.\n- 패키징은 \`tome build${kind === 'card' ? ' --charx' : ''}\`를 실행하세요.\n`;

  return {
    kind,
    id,
    name,
    textFiles,
    binaryFiles,
    summary: {
      folders: foldersSpec.length,
      entries: entryCount,
      greetings: greetings.length,
      regexScripts: customScripts.length,
      triggers: triggers.length,
      assets: extractedBinaryAssets.length,
    },
  };
}
