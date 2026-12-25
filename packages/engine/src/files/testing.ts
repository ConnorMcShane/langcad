// Readers for the 3MF bytes, used by the format tests and the kernel export tests. They read the file as a consumer would:
// the zip from its central directory, the XML by a strict parser, the meshes from the objects. Node's zlib does the inflating.
import { inflateRawSync, crc32 as zlibCrc32 } from 'node:zlib';
import { expect } from 'vitest';
import type { IndexedMesh } from './threemf';
import { crc32 } from './zip';

export type V3 = [number, number, number];

export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array;
  readonly crcOk: boolean;
}

/** Reads a zip from its central directory, inflates each entry and checks its CRC-32 with Node's own zlib. */
export function readZip(bytes: Uint8Array): ZipFile[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const files: ZipFile[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let e = 0; e < count; e++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const flags = view.getUint16(at + 8, true);
    expect(flags & 0x0800).toBe(0x0800); // UTF-8 names
    const method = view.getUint16(at + 10, true);
    expect(method).toBe(8);
    const crc = view.getUint32(at + 16, true);
    const csize = view.getUint32(at + 20, true);
    const usize = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packed = bytes.subarray(dataStart, dataStart + csize);
    const data = new Uint8Array(inflateRawSync(packed));
    expect(data.length).toBe(usize);
    files.push({ name, data, crcOk: zlibCrc32(data) === crc && crc32(data) === crc });
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

/**
 * A strict check of the XML we write: one root, every tag closed in order, attributes quoted, no stray '<' or '&', and
 * the declaration first. Returns the tags in document order, as name and attributes.
 */
export function parseXml(text: string): { name: string; attrs: Record<string, string>; closing: boolean; selfClosing: boolean }[] {
  expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  const tags: { name: string; attrs: Record<string, string>; closing: boolean; selfClosing: boolean }[] = [];
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*="[^"<]*")*)\s*(\/?)>|<\?xml[^>]*\?>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let roots = 0;
  let pos = 0;
  while ((m = re.exec(text)) !== null) {
    expect(m.index).toBe(pos); // nothing is skipped between tags
    pos = re.lastIndex;
    if (m[5] !== undefined) {
      // Text between tags: no bare '&' and no bare '>' (only entities).
      expect(m[5]).not.toMatch(/&(?!(amp|lt|gt|quot|apos);)/);
      expect(m[5]).not.toContain('>');
      continue;
    }
    if (m[0].startsWith('<?xml')) continue;
    const name = m[2]!;
    const closing = m[1] === '/';
    const selfClosing = m[4] === '/';
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(/([\w.:-]+)="([^"]*)"/g)) attrs[a[1]!] = a[2]!;
    if (closing) {
      expect(stack.pop()).toBe(name);
    } else {
      if (stack.length === 0) roots++;
      if (!selfClosing) stack.push(name);
    }
    tags.push({ name, attrs, closing, selfClosing });
  }
  expect(pos).toBe(text.length);
  expect(stack).toEqual([]);
  expect(roots).toBe(1);
  return tags;
}

/** Decodes the five XML entities, and nothing else: the reverse of xmlEscape for the names the tests use. */
export function unescape(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e as 'amp']!);
}

export function signedVolume(mesh: IndexedMesh): number {
  let v = 0;
  const p = (i: number): V3 => [mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [p(mesh.indices[t]!), p(mesh.indices[t + 1]!), p(mesh.indices[t + 2]!)];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

/** Every edge is used by exactly two triangles, once in each direction, so the surface is closed and consistently oriented. */
export function closedAndOriented(mesh: IndexedMesh): boolean {
  const uses = new Map<string, number>();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = mesh.indices[t + e]!;
      const b = mesh.indices[t + ((e + 1) % 3)]!;
      const key = `${a}>${b}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  for (const [key, n] of uses) {
    const [a, b] = key.split('>');
    if (n !== 1 || uses.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}


/** The objects of a model XML, each with its name and its welded mesh as the file gives it. */
export function objectsOf(xml: string): { name: string; mesh: IndexedMesh }[] {
  const tags = parseXml(xml);
  const out: { name: string; mesh: IndexedMesh }[] = [];
  let current: { name: string; vertices: number[]; triangles: number[] } | null = null;
  for (const t of tags) {
    if (t.name === 'object' && !t.closing) current = { name: unescape(t.attrs.name!), vertices: [], triangles: [] };
    else if (t.name === 'object' && t.closing) {
      out.push({ name: current!.name, mesh: { positions: new Float32Array(current!.vertices), indices: new Uint32Array(current!.triangles) } });
      current = null;
    } else if (current && t.name === 'vertex') current.vertices.push(Number(t.attrs.x), Number(t.attrs.y), Number(t.attrs.z));
    else if (current && t.name === 'triangle') current.triangles.push(Number(t.attrs.v1), Number(t.attrs.v2), Number(t.attrs.v3));
  }
  return out;
}

/** The model part of a 3MF file, as text. */
export function modelText(files: ZipFile[]): string {
  return new TextDecoder().decode(files.find((f) => f.name === '3D/3dmodel.model')!.data);
}

export { readGlb } from './glb';
export { boundsOf, signedVolume as volumeOf } from './mesh';
export { readObj } from './obj';
