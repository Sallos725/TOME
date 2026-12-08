import {
  buildRisuLorebookEntries,
  emitV3CardObject,
  serializeDeterministicJson,
} from './emitters.js';
import {
  decodeRisum,
  deterministicUuidV5,
  encodeRisum,
  type DecodedRisum,
  type RisuModulePayload,
} from './risum.js';
import type { AssetIR, BotIR } from './types.js';
import { createDeterministicZip, readZipEntries, type ZipEntryInput } from './zip.js';

const UTF8_DECODER = new TextDecoder('utf-8');

function classifyAssetType(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'png':
    case 'webp':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'avif':
    case 'svg':
    case 'bmp':
      return 'image';
    case 'mp3':
    case 'wav':
    case 'ogg':
    case 'flac':
    case 'm4a':
    case 'aac':
      return 'audio';
    case 'mp4':
    case 'webm':
    case 'mov':
    case 'mkv':
      return 'video';
    case 'otf':
    case 'ttf':
    case 'woff':
    case 'woff2':
      return 'fonts';
    case 'js':
    case 'ts':
    case 'lua':
    case 'css':
      return 'code';
    case 'obj':
    case 'glb':
    case 'gltf':
      return 'model';
    default:
      return 'other';
  }
}

export function detectBinaryImageType(bytes: Uint8Array): string {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'PNG';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'WEBP';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'JPEG';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'GIF';
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69
  ) {
    return 'AVIF';
  }
  return 'UNKNOWN';
}

function sanitizeZipStem(rawName: string, fallbackIndex: number): string {
  // Strip any extension if nameMode was 'filename', and replace path-unsafe chars
  const cleaned = rawName
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 100);
  return cleaned.length > 0 ? cleaned : `asset_${fallbackIndex}`;
}

export interface EmitCharxOptions {
  /** Force module.charx semantics (default: ir.manifest.kind === 'module'). */
  asModule?: boolean;
}

export function emitCharxBytes(
  ir: BotIR,
  timestamp: number,
  options: EmitCharxOptions = {},
): Uint8Array {
  const asModule = options.asModule ?? ir.manifest.kind === 'module';
  const v3Card = emitV3CardObject(ir, timestamp) as {
    spec: string;
    spec_version: string;
    data: Record<string, unknown>;
  };

  const data = v3Card.data;
  const extensions = (data.extensions as Record<string, unknown>) ?? {};
  const risuai = (extensions.risuai as Record<string, unknown>) ?? {};

  const customScripts = Array.isArray(risuai.customScripts)
    ? (risuai.customScripts as Record<string, unknown>[])
    : [];
  const triggerscript = Array.isArray(risuai.triggerscript)
    ? (risuai.triggerscript as Record<string, unknown>[])
    : [];

  // RisuAI exportCharacterCard('charx') moves customScripts and triggerscript into embedded module.risum
  delete risuai.customScripts;
  delete risuai.triggerscript;

  const iconAsset = ir.assets.find((a) => a.kind === 'icon');
  const otherAssets = ir.assets.filter((a) => a.kind === 'asset');

  if (asModule) {
    const mod = ir.module;
    data.name = mod?.name ?? ir.card.name;
    data.creator_notes = mod?.description ?? ir.card.creatorNotes;
    risuai.backgroundHTML = mod?.backgroundEmbedding ?? ir.card.backgroundHTML;
    risuai.toggles = mod?.customModuleToggle ?? ir.card.togglesRaw;
    risuai.lowLevelAccess = mod?.lowLevelAccess ?? false;
    risuai.hideChatIcon = mod?.hideIcon ?? false;
    if (mod?.namespace) {
      risuai.moduleNamespace = mod.namespace;
    }
    if (!iconAsset) {
      extensions.moduleNoneImage = true;
    }
  }

  const zipEntries: ZipEntryInput[] = [];
  const cardAssets: Array<{
    type: string;
    uri: string;
    name: string;
    ext: string;
  }> = [];
  const seenPaths = new Set<string>();

  if (iconAsset) {
    const ext = iconAsset.ext || 'png';
    const zipPath = `assets/icon/image/main.${ext}`;
    seenPaths.add(zipPath);
    cardAssets.push({
      type: 'icon',
      uri: `embeded://${zipPath}`,
      name: 'main',
      ext,
    });
    zipEntries.push({
      name: zipPath,
      data: iconAsset.bytes,
    });
  }

  for (let i = 0; i < otherAssets.length; i++) {
    const asset: AssetIR = otherAssets[i]!;
    const ext = asset.ext || 'png';
    const itype = classifyAssetType(ext);
    const baseDir = `assets/other/${itype}`;
    const stemBase = sanitizeZipStem(asset.name, i);

    let uniqueName = stemBase;
    let suffix = 0;
    while (seenPaths.has(`${baseDir}/${uniqueName}.${ext}`)) {
      suffix++;
      uniqueName = `${stemBase}_${suffix}`;
    }

    const zipPath = `${baseDir}/${uniqueName}.${ext}`;
    seenPaths.add(zipPath);

    cardAssets.push({
      type: 'x-risu-asset',
      uri: `embeded://${zipPath}`,
      name: asset.name,
      ext,
    });

    const imageType = detectBinaryImageType(asset.bytes);
    zipEntries.push({
      name: `x_meta/${uniqueName}.json`,
      data: JSON.stringify({ type: imageType }),
    });
    zipEntries.push({
      name: zipPath,
      data: asset.bytes,
    });
  }

  data.assets = cardAssets;

  // Embedded module.risum carrying regex, trigger, and Risu-format lorebook
  const displayName = String(data.name ?? ir.card.name);
  const embeddedModule: RisuModulePayload = {
    name: `${displayName} Module`,
    description: `Module for ${displayName}`,
    id: deterministicUuidV5(`${ir.manifest.id}:${asModule ? 'module-charx' : 'charx'}:embedded`),
    trigger: triggerscript,
    regex: customScripts,
    lorebook: buildRisuLorebookEntries(ir),
    assets: [],
  };

  zipEntries.push({
    name: 'module.risum',
    data: encodeRisum(embeddedModule, []),
  });

  zipEntries.push({
    name: 'card.json',
    data: serializeDeterministicJson(v3Card),
  });

  return createDeterministicZip(zipEntries, timestamp);
}

export function emitLegacyRisumBytes(ir: BotIR): Uint8Array {
  const otherAssets = ir.assets.filter((a) => a.kind === 'asset');
  const mod = ir.module;
  const displayName = mod?.name ?? ir.card.name;
  const v3Card = emitV3CardObject(ir, 0) as {
    data: { extensions: { risuai: Record<string, unknown> } };
  };
  const risuai = v3Card.data.extensions.risuai;
  const customScripts = Array.isArray(risuai.customScripts)
    ? (risuai.customScripts as Record<string, unknown>[])
    : [];
  const triggerscript = Array.isArray(risuai.triggerscript)
    ? (risuai.triggerscript as Record<string, unknown>[])
    : [];

  const payload: RisuModulePayload = {
    name: displayName,
    description: mod?.description ?? ir.card.creatorNotes,
    id: deterministicUuidV5(`${ir.manifest.id}:risum`),
    lorebook: buildRisuLorebookEntries(ir),
    regex: customScripts,
    trigger: triggerscript,
    lowLevelAccess: mod?.lowLevelAccess ?? false,
    hideIcon: mod?.hideIcon ?? false,
    backgroundEmbedding: mod?.backgroundEmbedding ?? ir.card.backgroundHTML,
    customModuleToggle: mod?.customModuleToggle ?? ir.card.togglesRaw,
    assets: otherAssets.map((a) => [a.name, '', a.ext]),
    ...(mod?.namespace ? { namespace: mod.namespace } : {}),
  };

  return encodeRisum(
    payload,
    otherAssets.map((a) => a.bytes),
  );
}

export interface InspectedCharx {
  card: Record<string, unknown>;
  embeddedModule: DecodedRisum | null;
  entryNames: string[];
  assetEntries: string[];
  xMetaEntries: string[];
}

export function inspectCharx(bytes: Uint8Array): InspectedCharx {
  const entries = readZipEntries(bytes);
  const entryNames = [...entries.keys()];

  const cardEntry = entries.get('card.json');
  if (!cardEntry) {
    throw new Error('Invalid .charx archive: missing card.json');
  }
  const card = JSON.parse(UTF8_DECODER.decode(cardEntry.data)) as Record<string, unknown>;

  const modEntry = entries.get('module.risum');
  const embeddedModule = modEntry ? decodeRisum(modEntry.data) : null;

  return {
    card,
    embeddedModule,
    entryNames,
    assetEntries: entryNames.filter((n) => n.startsWith('assets/')),
    xMetaEntries: entryNames.filter((n) => n.startsWith('x_meta/')),
  };
}
