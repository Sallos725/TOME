import { decodeRPack, encodeRPack } from './rpack.js';

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder('utf-8');

/** Fixed RFC 4122 URL namespace UUID used for deterministic TOME UUIDv5 generation. */
const TOME_UUID_NAMESPACE = new Uint8Array([
  0x6b, 0xa7, 0xb8, 0x11, 0x9d, 0xad, 0x11, 0xd1,
  0x80, 0xb4, 0x00, 0xc0, 0x4f, 0xd4, 0x30, 0xc8,
]);

/** Pure TypeScript SHA-1 (RFC 3174) for deterministic RFC 4122 UUID v5. */
function sha1(message: Uint8Array): Uint8Array {
  const bitLen = message.length * 8;
  const paddedLen = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);
  const rotl = (v: number, n: number) => ((v << n) | (v >>> (32 - n))) >>> 0;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]!) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const digest = new Uint8Array(20);
  const outView = new DataView(digest.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return digest;
}

export function deterministicUuidV5(name: string): string {
  const nameBytes = UTF8_ENCODER.encode(`tome:${name}`);
  const combined = new Uint8Array(TOME_UUID_NAMESPACE.length + nameBytes.length);
  combined.set(TOME_UUID_NAMESPACE, 0);
  combined.set(nameBytes, TOME_UUID_NAMESPACE.length);

  const hash = sha1(combined);
  const bytes = hash.slice(0, 16);
  // RFC 4122 version 5 & variant 10xx
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface RisuModulePayload {
  name: string;
  description: string;
  id: string;
  lorebook?: Record<string, unknown>[];
  regex?: Record<string, unknown>[];
  trigger?: Record<string, unknown>[];
  lowLevelAccess?: boolean;
  hideIcon?: boolean;
  backgroundEmbedding?: string;
  assets?: [string, string, string][];
  namespace?: string;
  customModuleToggle?: string;
  icon?: string;
}

export interface DecodedRisum {
  type: string;
  module: RisuModulePayload;
  assets: Uint8Array[];
}

export const RISUM_MAGIC = 0x6f; // 111
export const RISUM_VERSION = 0x00;

export function encodeRisum(
  modulePayload: RisuModulePayload,
  assetBuffers: Uint8Array[] = [],
): Uint8Array {
  const jsonStr = JSON.stringify(
    {
      module: modulePayload,
      type: 'risuModule',
    },
    null,
    2,
  );
  const encodedMain = encodeRPack(UTF8_ENCODER.encode(jsonStr));
  const encodedAssets = assetBuffers.map((buf) => encodeRPack(buf));

  let totalLen = 2 + 4 + encodedMain.length + 1;
  for (const asset of encodedAssets) {
    totalLen += 1 + 4 + asset.length;
  }

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  let pos = 0;

  out[pos++] = RISUM_MAGIC;
  out[pos++] = RISUM_VERSION;
  view.setUint32(pos, encodedMain.length, true);
  pos += 4;
  out.set(encodedMain, pos);
  pos += encodedMain.length;

  for (const asset of encodedAssets) {
    out[pos++] = 0x01;
    view.setUint32(pos, asset.length, true);
    pos += 4;
    out.set(asset, pos);
    pos += asset.length;
  }

  out[pos++] = 0x00;
  return out;
}

export function decodeRisum(bytes: Uint8Array): DecodedRisum {
  if (bytes.length < 7) {
    throw new Error(`Invalid .risum buffer: too short (${bytes.length} bytes)`);
  }
  if (bytes[0] !== RISUM_MAGIC) {
    throw new Error(`Invalid .risum magic byte: expected 0x6f, got 0x${bytes[0]!.toString(16)}`);
  }
  if (bytes[1] !== RISUM_VERSION) {
    throw new Error(`Unsupported .risum version: expected 0, got ${bytes[1]}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 2;
  const mainLen = view.getUint32(pos, true);
  pos += 4;

  if (pos + mainLen > bytes.length) {
    throw new Error(
      `Corrupt .risum payload length: ${mainLen} exceeds remaining ${bytes.length - pos} bytes`,
    );
  }

  const decodedMain = decodeRPack(bytes.subarray(pos, pos + mainLen));
  pos += mainLen;

  const parsed = JSON.parse(UTF8_DECODER.decode(decodedMain)) as {
    type?: unknown;
    module?: RisuModulePayload;
  };
  if (parsed.type !== 'risuModule' || !parsed.module || typeof parsed.module !== 'object') {
    throw new Error(`Unexpected .risum JSON envelope: expected type="risuModule"`);
  }

  const assets: Uint8Array[] = [];
  while (pos < bytes.length) {
    const marker = bytes[pos++];
    if (marker === 0x00) {
      break;
    }
    if (marker !== 0x01) {
      throw new Error(`Unexpected .risum block marker 0x${marker!.toString(16)} at offset ${pos - 1}`);
    }
    if (pos + 4 > bytes.length) {
      throw new Error(`Truncated .risum asset length at offset ${pos}`);
    }
    const assetLen = view.getUint32(pos, true);
    pos += 4;
    if (pos + assetLen > bytes.length) {
      throw new Error(`Truncated .risum asset payload at offset ${pos}`);
    }
    assets.push(decodeRPack(bytes.subarray(pos, pos + assetLen)));
    pos += assetLen;
  }

  return {
    type: parsed.type,
    module: parsed.module,
    assets,
  };
}
