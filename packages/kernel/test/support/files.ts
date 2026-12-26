/**
 * Files the import tests make themselves: no downloads. A ZIP writer (stored or deflated entries, with switches to damage
 * one on purpose), a 3MF package writer, binary STL meshes (a cube, a torus, an open cube) and a STEP text with named,
 * coloured solids in inches.
 */
import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../../src/import/zip.js';

export interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array | string;
  readonly deflate?: boolean;
  /** Writes a wrong CRC, to test that a damaged entry is refused. */
  readonly badCrc?: boolean;
  /** Claims a smaller uncompressed size than the data holds (a lying directory). */
  readonly claimSize?: number;
}

const enc = new TextEncoder();

/** A ZIP archive with the given entries. Local headers, central directory and end record, as the ZIP format defines them. */
export function makeZip(entries: readonly ZipEntry[], options: { encryptFirst?: boolean } = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  entries.forEach((e, i) => {
    const raw = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const data = e.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const method = e.deflate ? 8 : 0;
    const name = enc.encode(e.name);
    const crc = e.badCrc ? (crc32(raw) ^ 0xffff) >>> 0 : crc32(raw);
    const flags = options.encryptFirst && i === 0 ? 1 : 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, method, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, e.claimSize ?? raw.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, flags, true);
    cd.setUint16(10, method, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, e.claimSize ?? raw.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
  });
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return concat([...parts, ...central, new Uint8Array(end.buffer)]);
}

export function concat(list: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export interface Obj3mf {
  readonly id: number;
  readonly name?: string;
  readonly vertices?: readonly [number, number, number][];
  readonly triangles?: readonly [number, number, number][];
  /** Components of this object, instead of a mesh. */
  readonly components?: readonly { readonly objectid: number; readonly transform?: string }[];
}

/** The model part of a 3MF package. `items` are the build items. */
export function modelXml(objects: readonly Obj3mf[], items: readonly { objectid: number; transform?: string; path?: string }[], unit = 'millimeter'): string {
  const objs = objects
    .map((o) => {
      const body = o.components
        ? `<components>${o.components.map((c) => `<component objectid="${c.objectid}"${c.transform ? ` transform="${c.transform}"` : ''}/>`).join('')}</components>`
        : `<mesh><vertices>${(o.vertices ?? []).map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices><triangles>${(o.triangles ?? [])
            .map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`)
            .join('')}</triangles></mesh>`;
      return `<object id="${o.id}"${o.name ? ` name="${o.name}"` : ''} type="model">${body}</object>`;
    })
    .join('');
  const its = items.map((i) => `<item objectid="${i.objectid}"${i.transform ? ` transform="${i.transform}"` : ''}${i.path ? ` p:path="${i.path}"` : ''}/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="${unit}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources>${objs}</resources><build>${its}</build></model>`;
}

const RELS = `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;

/** A 3MF package holding one model part. */
export function threeMf(objects: readonly Obj3mf[], items: readonly { objectid: number; transform?: string; path?: string }[], unit = 'millimeter', extra: ZipEntry[] = []): Uint8Array {
  return makeZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types/>', deflate: true },
    { name: '_rels/.rels', data: RELS, deflate: true },
    { name: '3D/3dmodel.model', data: modelXml(objects, items, unit), deflate: true },
    ...extra,
  ]);
}

/** A binary STL. Each triangle is nine numbers; the normal is computed from the winding. */
export function binaryStl(triangles: Float64Array): Uint8Array {
  const n = triangles.length / 9;
  const out = new Uint8Array(84 + 50 * n);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const p = 9 * t;
    const o = 84 + 50 * t;
    const u = [triangles[p + 3]! - triangles[p]!, triangles[p + 4]! - triangles[p + 1]!, triangles[p + 5]! - triangles[p + 2]!];
    const w = [triangles[p + 6]! - triangles[p]!, triangles[p + 7]! - triangles[p + 1]!, triangles[p + 8]! - triangles[p + 2]!];
    const nrm = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const len = Math.hypot(nrm[0]!, nrm[1]!, nrm[2]!) || 1;
    [...nrm.map((x) => x / len), ...triangles.subarray(p, p + 9)].forEach((v, c) => dv.setFloat32(o + 4 * c, v, true));
  }
  return out;
}

/** A closed cube of side `s` with its origin at a corner, outward winding. 12 triangles. */
export function cubeTriangles(s: number, origin: readonly [number, number, number] = [0, 0, 0]): Float64Array {
  const p = (x: number, y: number, z: number): number[] => [origin[0] + x * s, origin[1] + y * s, origin[2] + z * s];
  const quads = [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)],
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) out.push(...a!, ...b!, ...c!, ...a!, ...c!, ...d!);
  return new Float64Array(out);
}

/** A torus about the Z axis, with major radius R and minor radius r, outward winding. 2 * nu * nv triangles. */
export function torusTriangles(R: number, r: number, nu: number, nv: number): Float64Array {
  const pt = (i: number, j: number): number[] => {
    const u = (2 * Math.PI * i) / nu;
    const v = (2 * Math.PI * j) / nv;
    return [(R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)];
  };
  const out: number[] = [];
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
      out.push(...a, ...d, ...c, ...a, ...c, ...b);
    }
  return new Float64Array(out);
}

/**
 * A STEP file of named, coloured boxes in inches, written by OCCT's own XCAF writer (the test generates it; nothing is
 * downloaded). The file's unit is inches, so the import must read the boxes back in millimetres.
 */
export async function stepInchesWithNames(): Promise<string> {
  const { OcctKernel } = await import('occt-wasm');
  const k = await OcctKernel.init();
  const doc = k.createXCAFDocument();
  const block = k.makeBox(50.8, 25.4, 12.7); // 2 x 1 x 0.5 in
  const pin = k.translate(k.makeBox(6.35, 6.35, 6.35), 76.2, 0, 0); // 0.25 in cube, 3 in along X
  doc.addShape(block, { name: 'Block', color: [1, 0, 0] });
  doc.addShape(pin, { name: 'Pin', color: [0, 0, 1] });
  return doc.exportSTEP({ unit: 'inch' });
}

/**
 * A STEP file of an assembly in an assembly: "Machine" holds a "Base" and, twice, the "Arm" assembly, which holds a "Rod".
 * The rod is 10 x 2 x 2 and stands 5 along X inside the arm. The first arm stands 100 along X, the second is turned 90
 * degrees about Z and stands 50 along Y.
 */
export async function stepNestedAssembly(): Promise<string> {
  const { OcctKernel } = await import('occt-wasm');
  const k = await OcctKernel.init();
  const doc = k.createXCAFDocument();
  const machine = doc.addShape(k.makeCompound([]), { assembly: true, name: 'Machine' });
  const arm = doc.addShape(k.makeCompound([]), { assembly: true, name: 'Arm' });
  const rod = doc.addShape(k.makeBox(10, 2, 2), { name: 'Rod' });
  doc.addReference(machine, doc.addShape(k.makeBox(20, 20, 5), { name: 'Base' }));
  doc.addReference(arm, rod, { matrix: [1, 0, 0, 5, 0, 1, 0, 0, 0, 0, 1, 0] });
  doc.addReference(machine, arm, { matrix: [1, 0, 0, 100, 0, 1, 0, 0, 0, 0, 1, 0] });
  doc.addReference(machine, arm, { matrix: [0, -1, 0, 0, 1, 0, 0, 50, 0, 0, 1, 0] });
  return doc.exportSTEP({ unit: 'mm' });
}

/**
 * A STEP file as other programs leave it: a 10 mm cube, a second part that is a cube with a loose sheet in it, and a sheet by
 * itself. `solids: false` writes the sheet only.
 */
export async function stepWithLooseSheets(solids = true): Promise<string> {
  const { OcctKernel } = await import('occt-wasm');
  const k = await OcctKernel.init();
  const doc = k.createXCAFDocument();
  const sheet = (x: number) => k.translate(k.makeRectangle(8, 8), x, 0, 30);
  if (solids) {
    doc.addShape(k.makeBox(10, 10, 10), { name: 'Cube' });
    doc.addShape(k.makeCompound([k.translate(k.makeBox(10, 10, 10), 40, 0, 0), sheet(40)]), { name: 'Mixed' });
  }
  doc.addShape(sheet(80), { name: 'Sheet' });
  return doc.exportSTEP({ unit: 'mm' });
}
