/**
 * The file readers of the import, with no kernel: ZIP, XML, 3MF and STL. Each damaged or hostile file must be refused with
 * a sentence in words, and a good file must read back exactly.
 */
import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { listZip, readZipEntry, InputError } from '../src/import/zip.js';
import { parseXml, childNamed } from '../src/import/xml.js';
import { readThreeMf, threeMfUnit } from '../src/import/threemf.js';
import { inspectStl, binaryStl } from '../src/import/stl.js';
import { mulAffine } from '../src/import/affine.js';
import { makeZip, threeMf, binaryStl as stlBytes, cubeTriangles, torusTriangles } from './support/files.js';

async function refusal(fn: () => unknown): Promise<InputError> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(InputError);
    return e as InputError;
  }
  throw new Error('expected a refusal');
}

describe('ZIP', () => {
  it('reads stored and deflated entries back exactly', async () => {
    const zip = makeZip([
      { name: 'a.txt', data: 'hello, stored' },
      { name: 'b.txt', data: 'hello, deflated, '.repeat(40), deflate: true },
    ]);
    const listing = listZip(zip);
    const a = await readZipEntry(zip, listing.entries.get('a.txt')!);
    const b = await readZipEntry(zip, listing.entries.get('b.txt')!);
    expect(new TextDecoder().decode(a)).toBe('hello, stored');
    expect(new TextDecoder().decode(b)).toBe('hello, deflated, '.repeat(40));
  });

  it('refuses a damaged entry by its checksum, in words', async () => {
    const zip = makeZip([{ name: 'm.model', data: '<model/>', badCrc: true }]);
    const err = await refusal(() => readZipEntry(zip, listZip(zip).entries.get('m.model')!));
    expect(err.message).toMatch(/fails its checksum/);
  });

  it('refuses an encrypted entry', () => {
    const zip = makeZip([{ name: 'secret.model', data: '<model/>' }], { encryptFirst: true });
    expect(() => listZip(zip)).toThrow(/encrypted/);
  });

  it('refuses a zip bomb before it inflates: the expansion ratio is over the limit', () => {
    const big = new Uint8Array(8 * 1024 * 1024);
    const packed = new Uint8Array(deflateRawSync(big));
    expect(packed.length).toBeLessThan(big.length / 200);
    const zip = makeZip([{ name: 'bomb.model', data: packed, claimSize: big.length }]);
    expect(() => listZip(zip)).toThrow(/expands far more/);
  });

  it('refuses a directory that lies about the size of an entry', async () => {
    const zip = makeZip([{ name: 'lie.model', data: '<model>0123456789</model>', deflate: true, claimSize: 12 }]);
    const err = await refusal(() => readZipEntry(zip, listZip(zip).entries.get('lie.model')!));
    expect(err.message).toMatch(/size/);
  });

  it('refuses a file that is not a ZIP, and a truncated one', () => {
    expect(() => listZip(new TextEncoder().encode('not a zip file at all, just text'))).toThrow(/not a 3MF package/);
    const zip = threeMf([], [], 'millimeter');
    expect(() => listZip(zip.subarray(0, zip.length - 30))).toThrow(InputError);
  });
});

describe('XML', () => {
  it('reads elements, attributes and the predefined entities', () => {
    const root = parseXml('<?xml version="1.0"?><!-- note --><a x="1 &amp; 2"><b y=\'q&quot;\'/><c>text</c></a>');
    expect(root.name).toBe('a');
    expect(root.attrs.x).toBe('1 & 2');
    expect(childNamed(root, 'b')!.attrs.y).toBe('q"');
  });

  it('refuses a DOCTYPE or an entity declaration, which could reach outside the file', () => {
    expect(() => parseXml('<!DOCTYPE model [<!ENTITY e SYSTEM "file:///etc/passwd">]><model>&e;</model>')).toThrow(/not allowed/);
    expect(() => parseXml('<model a="&unknown;"/>')).toThrow(/not allowed/);
  });

  it('refuses broken nesting and text after the root', () => {
    expect(() => parseXml('<a><b></a>')).toThrow(/damaged or not XML/);
    expect(() => parseXml('<a/>trailing')).toThrow(/damaged or not XML/);
  });
});

describe('units and transforms', () => {
  it('maps the 3MF unit names, and refuses the ones it cannot map exactly', () => {
    expect(threeMfUnit(undefined)).toBe('mm');
    expect(threeMfUnit('centimeter')).toBe('cm');
    expect(threeMfUnit('inch')).toBe('in');
    expect(() => threeMfUnit('foot')).toThrow(/Only millimetre/);
    expect(() => threeMfUnit('micron')).toThrow(/Only millimetre/);
  });

  it('applies the first transform, then the second, to a row vector', () => {
    const translate = [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0];
    const scale2 = [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0];
    // Point (1,0,0): scale first gives (2,0,0), then translate gives (12,0,0).
    const m = mulAffine(scale2, translate);
    const x = 1 * m[0]! + 0 * m[3]! + 0 * m[6]! + m[9]!;
    expect(x).toBe(12);
  });
});

describe('3MF', () => {
  it('reads two build items as two objects, with their transforms applied', async () => {
    const tri: [number, number, number][] = [[0, 1, 2]];
    const zip = threeMf(
      [
        { id: 1, name: 'Plate', vertices: [[0, 0, 0], [10, 0, 0], [0, 10, 0]], triangles: tri },
        { id: 2, name: 'Pin', vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], triangles: tri },
      ],
      [{ objectid: 1 }, { objectid: 2, transform: '1 0 0 0 1 0 0 0 1 20 0 5' }],
    );
    const model = await readThreeMf(zip);
    expect(model.units).toBe('mm');
    expect(model.objects.map((o) => o.name)).toEqual(['Plate', 'Pin']);
    expect(model.triangleCount).toBe(2);
    expect(Array.from(model.objects[1]!.triangles.subarray(0, 3))).toEqual([20, 0, 5]);
  });

  it('flattens components and reads the declared unit', async () => {
    const zip = threeMf(
      [
        { id: 1, vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2]] },
        { id: 2, components: [{ objectid: 1, transform: '1 0 0 0 1 0 0 0 1 5 0 0' }] },
      ],
      [{ objectid: 2 }],
      'centimeter',
    );
    const model = await readThreeMf(zip);
    expect(model.units).toBe('cm');
    expect(model.triangleCount).toBe(1);
    expect(model.objects[0]!.triangles[0]).toBe(5);
  });

  it('counts triangles before storing them: a package over the limit is refused as too large', async () => {
    // Varied coordinates, so the XML does not compress past the expansion limit: the triangle count is what is tested here.
    let seed = 7;
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 100;
    const verts: [number, number, number][] = [];
    for (let i = 0; i < 300_000; i++) verts.push([rnd(), rnd(), rnd()]);
    const tris: [number, number, number][] = [];
    for (let i = 0; i < 100_001; i++) tris.push([i % 300_000, (i * 7 + 1) % 300_000, (i * 13 + 2) % 300_000]);
    const zip = threeMf([{ id: 1, vertices: verts, triangles: tris }], [{ objectid: 1 }]);
    const err = await refusal(() => readThreeMf(zip));
    expect(err.code).toBe('IMPORT_TOO_LARGE');
    expect(err.message).toMatch(/limit is 100,000 triangles/);
  });

  it('refuses a reference to another file in the package, rather than following it', async () => {
    const zip = threeMf([{ id: 1, vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2]] }], [{ objectid: 1, path: '/3D/other.model' }]);
    const err = await refusal(() => readThreeMf(zip));
    expect(err.message).toMatch(/refers to another file/);
  });

  it('refuses a triangle that names a vertex the object does not have', async () => {
    const zip = threeMf([{ id: 1, vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], triangles: [[0, 1, 7]] }], [{ objectid: 1 }]);
    const err = await refusal(() => readThreeMf(zip));
    expect(err.message).toMatch(/not in its object/);
  });

  it('refuses a package with no model part', async () => {
    const zip = makeZip([{ name: '_rels/.rels', data: '<Relationships/>', deflate: true }]);
    const err = await refusal(() => readThreeMf(zip));
    expect(err.message).toMatch(/no 3D model part/);
  });

  it('refuses a component that refers to itself', async () => {
    const zip = threeMf([{ id: 1, components: [{ objectid: 1 }] }], [{ objectid: 1 }]);
    const err = await refusal(() => readThreeMf(zip));
    expect(err.message).toMatch(/refers to itself/);
  });
});

describe('STL', () => {
  it('reads the triangle count of a binary STL, and of an ASCII one', () => {
    expect(inspectStl(stlBytes(cubeTriangles(10)))).toEqual({ format: 'binary', triangles: 12 });
    const ascii = new TextEncoder().encode('solid t\n facet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 1 0 0\n vertex 0 1 0\n endloop\n endfacet\nendsolid t\n');
    expect(inspectStl(ascii)).toEqual({ format: 'ascii', triangles: 1 });
  });

  it('names a truncated binary STL, and refuses a file that is neither', () => {
    const cube = stlBytes(cubeTriangles(10));
    expect(() => inspectStl(cube.subarray(0, cube.length - 20))).toThrow(/cut short/);
    expect(() => inspectStl(new TextEncoder().encode('this is plain text that is long enough'))).toThrow(/not a binary or ASCII/);
  });

  it('refuses an STL over the triangle limit before the kernel reads it', () => {
    const bytes = new Uint8Array(84 + 50 * 100_001);
    new DataView(bytes.buffer).setUint32(80, 100_001, true);
    expect(() => inspectStl(bytes)).toThrow(/limit is 100,000 triangles/);
  });

  it('writes a binary STL that reads back with the same triangles', () => {
    const tor = torusTriangles(30, 10, 24, 16);
    expect(inspectStl(binaryStl(tor)).triangles).toBe(tor.length / 9);
  });
});
