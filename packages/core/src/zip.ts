import { inflateSync } from 'fflate';

/**
 * Pure TypeScript deterministic ZIP archiver (STORE / method 0) & reader
 * supporting both STORE (method 0) and DEFLATE (method 8, as emitted by RisuAI/fflate).
 *
 * Zero Node dependencies (ADR-0001, ADR-0010).
 * Uses UTF-8 filename flag (0x0800), IEEE CRC-32, and UTC DOS timestamps
 * derived from the deterministic build timestamp.
 */

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder('utf-8');

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function unixToDosDateTime(unixSeconds: number): { dosTime: number; dosDate: number } {
  // ZIP DOS timestamps start at 1980-01-01 00:00:00 UTC
  const safeUnix = Number.isFinite(unixSeconds) ? Math.max(315532800, Math.floor(unixSeconds)) : 315532800;
  const d = new Date(safeUnix * 1000);
  const year = Math.min(2107, Math.max(1980, d.getUTCFullYear()));
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const seconds = Math.floor(d.getUTCSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

export interface ZipEntryInput {
  name: string;
  data: Uint8Array | string;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  crc32: number;
  compressionMethod: number;
}

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const UTF8_FLAG = 0x0800;

export function createDeterministicZip(
  entries: ZipEntryInput[],
  timestampUnix = 315532800,
): Uint8Array {
  const { dosTime, dosDate } = unixToDosDateTime(timestampUnix);

  const prepared = entries.map((entry) => {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBytes = UTF8_ENCODER.encode(cleanName);
    const dataBytes = typeof entry.data === 'string' ? UTF8_ENCODER.encode(entry.data) : entry.data;
    const checksum = crc32(dataBytes);
    return { nameBytes, dataBytes, checksum };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    localSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralSize += 46 + item.nameBytes.length;
  }

  const totalSize = localSize + centralSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  const offsets: number[] = [];
  let pos = 0;

  // Local file headers + file data
  for (const item of prepared) {
    offsets.push(pos);
    view.setUint32(pos, LOCAL_FILE_HEADER_SIG, true);
    pos += 4;
    view.setUint16(pos, 20, true); // version needed to extract (2.0)
    pos += 2;
    view.setUint16(pos, UTF8_FLAG, true); // general purpose bit flag (UTF-8)
    pos += 2;
    view.setUint16(pos, 0, true); // compression method: 0 = STORE
    pos += 2;
    view.setUint16(pos, dosTime, true);
    pos += 2;
    view.setUint16(pos, dosDate, true);
    pos += 2;
    view.setUint32(pos, item.checksum, true);
    pos += 4;
    view.setUint32(pos, item.dataBytes.length, true); // compressed size
    pos += 4;
    view.setUint32(pos, item.dataBytes.length, true); // uncompressed size
    pos += 4;
    view.setUint16(pos, item.nameBytes.length, true);
    pos += 2;
    view.setUint16(pos, 0, true); // extra field length
    pos += 2;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
    out.set(item.dataBytes, pos);
    pos += item.dataBytes.length;
  }

  const centralDirOffset = pos;

  // Central directory headers
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i]!;
    view.setUint32(pos, CENTRAL_DIR_HEADER_SIG, true);
    pos += 4;
    view.setUint16(pos, 20, true); // version made by
    pos += 2;
    view.setUint16(pos, 20, true); // version needed
    pos += 2;
    view.setUint16(pos, UTF8_FLAG, true);
    pos += 2;
    view.setUint16(pos, 0, true); // STORE
    pos += 2;
    view.setUint16(pos, dosTime, true);
    pos += 2;
    view.setUint16(pos, dosDate, true);
    pos += 2;
    view.setUint32(pos, item.checksum, true);
    pos += 4;
    view.setUint32(pos, item.dataBytes.length, true);
    pos += 4;
    view.setUint32(pos, item.dataBytes.length, true);
    pos += 4;
    view.setUint16(pos, item.nameBytes.length, true);
    pos += 2;
    view.setUint16(pos, 0, true); // extra len
    pos += 2;
    view.setUint16(pos, 0, true); // comment len
    pos += 2;
    view.setUint16(pos, 0, true); // disk number
    pos += 2;
    view.setUint16(pos, 0, true); // internal attrs
    pos += 2;
    view.setUint32(pos, 0, true); // external attrs
    pos += 4;
    view.setUint32(pos, offsets[i]!, true); // local header offset
    pos += 4;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
  }

  // End of central directory record
  view.setUint32(pos, END_OF_CENTRAL_DIR_SIG, true);
  pos += 4;
  view.setUint16(pos, 0, true); // disk number
  pos += 2;
  view.setUint16(pos, 0, true); // central dir start disk
  pos += 2;
  view.setUint16(pos, prepared.length, true);
  pos += 2;
  view.setUint16(pos, prepared.length, true);
  pos += 2;
  view.setUint32(pos, centralSize, true);
  pos += 4;
  view.setUint32(pos, centralDirOffset, true);
  pos += 4;
  view.setUint16(pos, 0, true); // zip comment length
  pos += 2;

  return out;
}

export function readZipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  if (bytes.length < 22) {
    throw new Error('Invalid ZIP archive: too short');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (scan backwards up to 65557 bytes)
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === END_OF_CENTRAL_DIR_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  const result = new Map<string, ZipEntry>();
  let pos = centralDirOffset;

  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(pos, true) !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error(`Invalid ZIP central directory entry at offset ${pos}`);
    }
    const method = view.getUint16(pos + 10, true);
    const expectedCrc = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);

    const name = UTF8_DECODER.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (view.getUint32(localOffset, true) !== LOCAL_FILE_HEADER_SIG) {
      throw new Error(`Invalid ZIP local header for "${name}" at offset ${localOffset}`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const rawData = bytes.slice(dataStart, dataStart + compSize);

    let data: Uint8Array;
    if (method === 0) {
      data = rawData;
    } else if (method === 8) {
      data = inflateSync(rawData);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for entry "${name}"`);
    }

    if (expectedCrc !== 0 || data.length > 0) {
      const actualCrc = crc32(data);
      if (actualCrc !== expectedCrc) {
        throw new Error(`CRC-32 mismatch for ZIP entry "${name}"`);
      }
    }

    result.set(name, {
      name,
      data,
      crc32: expectedCrc,
      compressionMethod: method,
    });
  }

  return result;
}
