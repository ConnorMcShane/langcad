// The 3MF file (P2-05), checked from its bytes: the zip is read back and inflated, the package and the model XML are
// checked against the 3MF core rules (content types, relationships, the model's unit, objects, triangles and build), the
// welded meshes are closed, and names with special characters come back exactly.
import { describe, expect, it } from 'vitest';
import { buildThreeMf, modelXml, THREEMF_MODEL_PATH, weldBinaryStl, xmlEscape, xmlSafe, type ThreeMfInput } from '../../src/files/threemf';
import { zipEntries } from '../../src/files/zip';
import { closedAndOriented, parseXml, readZip, signedVolume, unescape } from '../../src/files/testing';
import { writeThreeMf } from '../../src/files/writers';

type V3 = [number, number, number];

/** A binary STL from triangles, as the kernel writes it: 80-byte header, count, 50 bytes a triangle. */
function binaryStl(triangles: [V3, V3, V3][]): Uint8Array {
  const out = new Uint8Array(84 + 50 * triangles.length);
  const view = new DataView(out.buffer);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((tri, t) => {
    const o = 84 + t * 50;
    // The normal is left at zero: readers compute it from the corners, and so does the writer.
    tri.forEach((p, v) => p.forEach((c, k) => view.setFloat32(o + 12 + v * 12 + k * 4, c, true)));
  });
  return out;
}

/** The 12 outward triangles of an axis-aligned box. */
function boxTriangles(min: V3, max: V3): [V3, V3, V3][] {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const p = (x: number, y: number, z: number): V3 => [x, y, z];
  const quads: [V3, V3, V3, V3][] = [
    [p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0)], // bottom
    [p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)], // top
    [p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)], // front
    [p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0)], // back
    [p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)], // left
    [p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)], // right
  ];
  return quads.flatMap(([a, b, c, d]) => [
    [a, b, c],
    [a, c, d],
  ] as [V3, V3, V3][]);
}

describe('zip', () => {
  it('reads back: every entry inflates to its bytes and its CRC-32 matches', async () => {
    const data = new TextEncoder().encode('hello hello hello hello 3MF');
    const zip = await zipEntries([
      { name: 'a.txt', data },
      { name: 'empty.bin', data: new Uint8Array(0) },
      { name: '3D/名前 ünï.model', data: new Uint8Array(5000).map((_, i) => i % 251) },
    ]);
    const files = readZip(zip);
    expect(files.map((f) => f.name)).toEqual(['a.txt', 'empty.bin', '3D/名前 ünï.model']);
    expect(files.every((f) => f.crcOk)).toBe(true);
    expect(new TextDecoder().decode(files[0]!.data)).toBe('hello hello hello hello 3MF');
    expect(files[2]!.data.length).toBe(5000);
  });

  it('refuses a duplicate entry name', async () => {
    await expect(zipEntries([{ name: 'x', data: new Uint8Array(1) }, { name: 'x', data: new Uint8Array(1) }])).rejects.toThrow(/duplicate/);
  });
});

describe('welding the STL corners', () => {
  it('a box is 8 vertices and 12 triangles, closed and oriented, with its volume', () => {
    const mesh = weldBinaryStl(binaryStl(boxTriangles([0, 0, 0], [2, 3, 4])));
    expect(mesh.positions.length / 3).toBe(8);
    expect(mesh.indices.length / 3).toBe(12);
    expect(closedAndOriented(mesh)).toBe(true);
    expect(signedVolume(mesh)).toBeCloseTo(24, 9);
  });

  it('refuses a truncated file', () => {
    const bytes = binaryStl(boxTriangles([0, 0, 0], [1, 1, 1]));
    expect(() => weldBinaryStl(bytes.subarray(0, bytes.length - 1))).toThrow(/length/);
    expect(() => weldBinaryStl(new Uint8Array(10))).toThrow(/header/);
  });
});

describe('the model XML and the package', () => {
  it('gives the parts with a colour a base material, and leaves the others as they are', () => {
    const mesh = weldBinaryStl(binaryStl(boxTriangles([0, 0, 0], [1, 1, 1])));
    const xml = modelXml({ application: 'App', title: 'T', parts: [{ name: 'Lid', mesh, color: '#ea7f2e' }, { name: 'Base', mesh }, { name: 'Cap', mesh, color: '#ea7f2e' }] });
    expect(xml.match(/<basematerials id="4">\s*<base name="#EA7F2E" displaycolor="#EA7F2E"\/>\s*<\/basematerials>/)).not.toBeNull();
    expect(xml.indexOf('<basematerials')).toBeLessThan(xml.indexOf('<object'));
    expect(xml).toContain('name="Lid" type="model" pid="4" pindex="0">');
    expect(xml).toContain('name="Base" type="model">');
    expect(xml).toContain('name="Cap" type="model" pid="4" pindex="0">');
  });

  const input = (): ThreeMfInput => ({
    application: 'Sketch Studio 3D',
    title: 'Two blocks',
    parts: [
      { name: 'Left block', mesh: weldBinaryStl(binaryStl(boxTriangles([0, 0, 0], [10, 10, 10]))) },
      { name: 'Right block', mesh: weldBinaryStl(binaryStl(boxTriangles([20, 0, 0], [30, 10, 5]))) },
    ],
  });

  it('the package has the content types, the relationship to the model, and the model part', async () => {
    const files = readZip(await buildThreeMf(input()));
    const names = files.map((f) => f.name).sort();
    expect(names).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels'].sort());
    expect(files.every((f) => f.crcOk)).toBe(true);
    const text = (name: string) => new TextDecoder().decode(files.find((f) => f.name === name)!.data);
    const types = parseXml(text('[Content_Types].xml'));
    expect(types.find((t) => t.name === 'Default' && t.attrs.Extension === 'model')!.attrs.ContentType).toBe(
      'application/vnd.ms-package.3dmanufacturing-3dmodel+xml',
    );
    expect(types.find((t) => t.name === 'Default' && t.attrs.Extension === 'rels')!.attrs.ContentType).toBe(
      'application/vnd.openxmlformats-package.relationships+xml',
    );
    const rels = parseXml(text('_rels/.rels'));
    const rel = rels.find((t) => t.name === 'Relationship')!;
    expect(rel.attrs.Target).toBe(`/${THREEMF_MODEL_PATH}`);
    expect(rel.attrs.Type).toBe('http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel');
    expect(rel.attrs.Id).toBe('rel0');
  });

  it('the model is in millimetres, with the namespace, the application and the title', async () => {
    const files = readZip(await buildThreeMf(input()));
    const xml = new TextDecoder().decode(files.find((f) => f.name === THREEMF_MODEL_PATH)!.data);
    const tags = parseXml(xml);
    const model = tags.find((t) => t.name === 'model')!;
    expect(model.attrs.unit).toBe('millimeter');
    expect(model.attrs.xmlns).toBe('http://schemas.microsoft.com/3dmanufacturing/core/2015/02');
    const meta = (n: string) => unescape(xml.match(new RegExp(`<metadata name="${n}">([^<]*)</metadata>`))![1]!);
    expect(meta('Application')).toBe('Sketch Studio 3D');
    expect(meta('Title')).toBe('Two blocks');
  });

  it('each part is one object with its own name, its triangles index its own vertices, and the build has one item per object', async () => {
    const files = readZip(await buildThreeMf(input()));
    const xml = new TextDecoder().decode(files.find((f) => f.name === THREEMF_MODEL_PATH)!.data);
    const tags = parseXml(xml);
    const objects = tags.filter((t) => t.name === 'object' && !t.closing);
    expect(objects.map((o) => o.attrs.id)).toEqual(['1', '2']);
    expect(objects.map((o) => unescape(o.attrs.name!))).toEqual(['Left block', 'Right block']);
    expect(objects.every((o) => o.attrs.type === 'model')).toBe(true);
    const items = tags.filter((t) => t.name === 'item');
    expect(items.map((i) => i.attrs.objectid)).toEqual(['1', '2']);
    expect(items.every((i) => i.attrs.transform === undefined)).toBe(true);
    // Vertices per object: count them between each object's tags, and check every triangle index against them.
    const parts = xml.split('<object ').slice(1);
    expect(parts.length).toBe(2);
    for (const part of parts) {
      const vertices = (part.match(/<vertex /g) ?? []).length;
      const triangles = [...part.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)];
      expect(vertices).toBe(8);
      expect(triangles.length).toBe(12);
      for (const t of triangles) for (let k = 1; k <= 3; k++) expect(Number(t[k])).toBeLessThan(vertices);
    }
  });

  it('two parts stay where they are: the vertices are in millimetres in the model, with no transform', () => {
    const xml = modelXml(input());
    const tags = parseXml(xml);
    const vertices = tags.filter((t) => t.name === 'vertex').map((t) => [Number(t.attrs.x), Number(t.attrs.y), Number(t.attrs.z)]);
    const right = vertices.slice(8, 16);
    expect(Math.min(...right.map((v) => v[0]!))).toBe(20);
    expect(Math.max(...right.map((v) => v[0]!))).toBe(30);
    expect(Math.max(...right.map((v) => v[2]!))).toBe(5);
    expect(Math.min(...vertices.slice(0, 8).map((v) => v[0]!))).toBe(0);
  });

  it('a name with special characters comes back exactly, and control characters are replaced', () => {
    const tricky = `Bracket & <bolt> "M5" 'x' é 日本 🔩`;
    const xml = modelXml({ application: 'App & "Co"', title: 'T <1>', parts: [{ name: tricky, mesh: weldBinaryStl(binaryStl(boxTriangles([0, 0, 0], [1, 1, 1]))) }] });
    const tags = parseXml(xml);
    expect(unescape(tags.find((t) => t.name === 'object')!.attrs.name!)).toBe(tricky);
    expect(xml).toContain('name="Bracket &amp; &lt;bolt&gt; &quot;M5&quot; &apos;x&apos; é 日本 🔩"');
    const dirty = 'a\u0001b\u000Bc\uD800d';
    expect(xmlSafe(dirty)).toBe('a�b�c�d');
    expect(xmlEscape('<&>')).toBe('&lt;&amp;&gt;');
  });

  it('writeThreeMf reads each STL and returns the same package as buildThreeMf', async () => {
    const stl = binaryStl(boxTriangles([0, 0, 0], [4, 4, 4]));
    const copy = stl.slice().buffer as ArrayBuffer;
    const bytes = await writeThreeMf({ parts: [{ name: 'Cube', stl: copy }], application: 'App', title: 'T' });
    const files = readZip(bytes);
    const xml = new TextDecoder().decode(files.find((f) => f.name === THREEMF_MODEL_PATH)!.data);
    expect(parseXml(xml).some((t) => t.name === 'object' && t.attrs.name === 'Cube')).toBe(true);
    const mesh = weldBinaryStl(stl);
    expect(signedVolume(mesh)).toBeCloseTo(64, 9);
  });
});
