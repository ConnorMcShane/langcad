/**
 * A small, defensive ZIP reader for 3MF packages. No dependency: stored and deflated entries are read, deflate goes through
 * the platform's own DecompressionStream (browsers and Node). Everything the file says about itself is checked: the
 * central directory, the local headers, sizes, CRC-32, and the expansion ratio (a zip bomb is refused before it inflates).
 * Errors are plain sentences for the user, raised as InputError.
 */
import {
  MAX_ZIP_ENTRIES,
  MAX_ZIP_ENTRY_BYTES,
  MAX_ZIP_RATIO,
  MAX_ZIP_TOTAL_BYTES,
  megabytes,
} from './limits.js';

/** A file the user gave us that cannot be read. The message is the sentence shown to the user. */
export class InputError extends Error {
  readonly code: 'IMPORT_FAILED' | 'IMPORT_TOO_LARGE';
  constructor(message: string, code: 'IMPORT_FAILED' | 'IMPORT_TOO_LARGE' = 'IMPORT_FAILED') {
    super(message);
    this.name = 'InputError';
    this.code = code;
  }
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly crc: number;
  readonly localOffset: number;
}

/** The entries of a package, by name. Names are read as UTF-8 and kept exactly as stored. */
export interface ZipListing {
  readonly entries: ReadonlyMap<string, ZipEntry>;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Reads the central directory. Refuses encrypted, ZIP64 and malformed packages. Reads no entry data. */
export function listZip(bytes: Uint8Array): ZipListing {
  if (bytes.byteLength < 22) throw new InputError('The file is too short to be a 3MF package (a ZIP archive).');
  const dv = view(bytes);
  // The end-of-central-directory record is the last 22 bytes, unless a comment follows it (at most 65,535 bytes).
  let eocd = -1;
  const floor = Math.max(0, bytes.byteLength - 22 - 0xffff);
  for (let i = bytes.byteLength - 22; i >= floor; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new InputError('The file is not a 3MF package: no ZIP directory was found at its end.');
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new InputError('The package uses ZIP64, which this reader does not support. Save the 3MF again without ZIP64.');
  }
  if (count > MAX_ZIP_ENTRIES) throw new InputError(`The package lists ${count} files. The limit is ${MAX_ZIP_ENTRIES}.`);
  if (cdOffset + cdSize > eocd) throw new InputError('The package directory is damaged: it runs past its own end.');
  const entries = new Map<string, ZipEntry>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let at = cdOffset;
  for (let n = 0; n < count; n++) {
    if (at + 46 > eocd || dv.getUint32(at, true) !== SIG_CENTRAL) throw new InputError('The package directory is damaged.');
    const flags = dv.getUint16(at + 8, true);
    const method = dv.getUint16(at + 10, true);
    const crc = dv.getUint32(at + 16, true);
    const compressedSize = dv.getUint32(at + 20, true);
    const size = dv.getUint32(at + 24, true);
    const nameLen = dv.getUint16(at + 28, true);
    const extraLen = dv.getUint16(at + 30, true);
    const commentLen = dv.getUint16(at + 32, true);
    const localOffset = dv.getUint32(at + 42, true);
    const nameStart = at + 46;
    if (nameStart + nameLen > eocd) throw new InputError('The package directory is damaged.');
    let name: string;
    try {
      name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    } catch {
      throw new InputError('A file name in the package is not valid text.');
    }
    if (flags & 0x1) throw new InputError(`The package file ${name} is encrypted. A 3MF with a password cannot be imported.`);
    if (method !== METHOD_STORED && method !== METHOD_DEFLATE) throw new InputError(`The package file ${name} uses a compression method this reader does not support.`);
    if (size > MAX_ZIP_ENTRY_BYTES) throw new InputError(`The package file ${name} would expand to ${megabytes(size)}. The limit is ${megabytes(MAX_ZIP_ENTRY_BYTES)}.`);
    if (compressedSize > 0 && size / compressedSize > MAX_ZIP_RATIO) {
      throw new InputError(`The package file ${name} expands far more than a 3MF file should. It is refused as unsafe.`);
    }
    if (!entries.has(name)) entries.set(name, { name, method, compressedSize, size, crc, localOffset });
    at = nameStart + nameLen + extraLen + commentLen;
  }
  let total = 0;
  for (const e of entries.values()) total += e.size;
  if (total > MAX_ZIP_TOTAL_BYTES) throw new InputError(`The package would expand to ${megabytes(total)}. The limit is ${megabytes(MAX_ZIP_TOTAL_BYTES)}.`);
  return { entries };
}

/** The bytes of one entry, checked against its size and CRC. The stream is cut off at the declared size, so a lie is caught. */
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const dv = view(bytes);
  const at = entry.localOffset;
  if (at + 30 > bytes.byteLength || dv.getUint32(at, true) !== SIG_LOCAL) {
    throw new InputError(`The package file ${entry.name} is damaged: its header is missing.`);
  }
  const nameLen = dv.getUint16(at + 26, true);
  const extraLen = dv.getUint16(at + 28, true);
  const start = at + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (end > bytes.byteLength) throw new InputError(`The package file ${entry.name} is cut short.`);
  const data = bytes.subarray(start, end);
  let out: Uint8Array;
  if (entry.method === METHOD_STORED) {
    if (data.byteLength !== entry.size) throw new InputError(`The package file ${entry.name} has the wrong size.`);
    out = data;
  } else {
    out = await inflate(data, entry.size, entry.name);
  }
  if (out.byteLength !== entry.size) throw new InputError(`The package file ${entry.name} does not hold the size its directory gives.`);
  if (crc32(out) !== entry.crc) throw new InputError(`The package file ${entry.name} fails its checksum: the file is damaged.`);
  return out;
}

async function inflate(data: Uint8Array, expected: number, name: string): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new InputError('This browser cannot read compressed 3MF files (no DecompressionStream). Use a STEP or STL file instead.');
  }
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > expected) {
        await reader.cancel();
        throw new InputError(`The package file ${name} expands beyond the size its directory gives. It is refused as unsafe.`);
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof InputError) throw err;
    throw new InputError(`The package file ${name} is damaged: it cannot be decompressed.`);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
