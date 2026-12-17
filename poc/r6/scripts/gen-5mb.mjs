// R6-00: generate the ~5 MB test files ourselves (no downloads). Output goes to a scratch folder, never to the repo.
// Usage: node scripts/gen-5mb.mjs [outDir]   (default: the R6-00 scratch folder)
// Files: torus.stl (binary STL, ~100k triangles), plate.step (AP214 STEP, many holes, named and coloured),
//        torus.3mf (3MF zip with XML and triangles, sized to about 5 MB on disk).
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { deflateRawSync, crc32 } from 'node:zlib';
import { join } from 'node:path';
import { initKernel, V, row } from './common.mjs';

const OUT = process.argv[2] ?? '/private/tmp/claude-501/s/468759476169/scratchpad/r6-00';
mkdirSync(OUT, { recursive: true });

/** Parametric torus as an indexed triangle mesh (outward normals). nu*nv cells, 2 triangles each. */
export function torusMesh(R, r, nu, nv) {
  const pos = [];
  for (let i = 0; i < nu; i++) {
    const u = (i / nu) * 2 * Math.PI;
    for (let j = 0; j < nv; j++) {
      const v = (j / nv) * 2 * Math.PI;
      pos.push([(R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)]);
    }
  }
  const tris = [];
  const id = (i, j) => ((i % nu) * nv + (j % nv));
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
    tris.push([a, b, c], [a, c, d]);
  }
  return { pos, tris };
}

/** Binary STL bytes from triangle list. */
export function binaryStl(mesh, name = 'torus') {
  const T = mesh.tris.length;
  const buf = Buffer.alloc(84 + 50 * T);
  buf.write(name.padEnd(80, ' ').slice(0, 80), 0, 'ascii');
  buf.writeUInt32LE(T, 80);
  let o = 84;
  for (const [a, b, c] of mesh.tris) {
    const A = mesh.pos[a], B = mesh.pos[b], C = mesh.pos[c];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const L = Math.hypot(...n) || 1; n = n.map((x) => x / L);
    for (const x of [...n, ...A, ...B, ...C]) { buf.writeFloatLE(x, o); o += 4; }
    buf.writeUInt16LE(0, o); o += 2;
  }
  return buf;
}

/** Minimal ZIP writer (deflate), enough for a 3MF package. */
export function zip(files) {
  const parts = []; const central = []; let offset = 0;
  for (const [name, data] of files) {
    const raw = Buffer.from(data, 'utf8');
    const comp = deflateRawSync(raw, { level: 9 });
    const nameB = Buffer.from(name, 'utf8');
    const crc = crc32(raw) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nameB.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, nameB, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameB.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameB);
    offset += lh.length + nameB.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** 3MF package (core spec 1.x): content types, relationship, one object with a mesh in millimetres. */
export function threeMF(mesh) {
  const v = mesh.pos.map((p) => `<vertex x="${p[0].toFixed(5)}" y="${p[1].toFixed(5)}" z="${p[2].toFixed(5)}"/>`).join('');
  const t = mesh.tris.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('');
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices>${v}</vertices><triangles>${t}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`;
  const ct = `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return zip([['[Content_Types].xml', ct], ['_rels/.rels', rels], ['3D/3dmodel.model', model]]);
}

if (process.argv[1] && process.argv[1].endsWith('gen-5mb.mjs')) {
  // 1. STL: 99,904 triangles (about 5.0 MB).
  const big = torusMesh(30, 10, 224, 223);
  writeFileSync(join(OUT, 'torus.stl'), binaryStl(big));
  // 2. 3MF: a finer torus so that the zipped package lands near 5 MB.
  let fine = torusMesh(30, 10, 300, 300);
  let z = threeMF(fine);
  while (z.length < 5_000_000) { fine = torusMesh(30, 10, Math.round(fine.tris.length / 2 / 300 * 1.1) + 1, 300); z = threeMF(fine); }
  writeFileSync(join(OUT, 'torus.3mf'), z);
  // 3. STEP: a plate with a grid of holes, one named and coloured part per plate, with names and colours via XCAF.
  const { kernel: k } = await initKernel();
  const nHoles = Number(process.env.HOLES ?? 1800);  // tuned so the STEP file is about 5 MB
  const side = Math.ceil(Math.sqrt(nHoles));
  let plate = k.makeBox(side * 6 + 4, side * 6 + 4, 8);
  const tools = [];
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) {
    if (tools.length >= nHoles) break;
    const c = k.makeCylinder(1.5, 20);
    tools.push(k.translate(c, 2 + i * 6 + 3, 2 + j * 6 + 3, -6));
  }
  const cut = k.cut(plate, k.makeCompound(tools));   // one compound tool: cutAll with 1800 tools was too slow to finish
  const doc = k.createXCAFDocument();
  const label = doc.addShape(cut, { name: 'Perforated plate', color: [0.6, 0.6, 0.7] });
  const text = doc.exportSTEP({ unit: 'mm' });
  writeFileSync(join(OUT, 'plate.step'), text);
  const sizes = ['torus.stl', 'torus.3mf', 'plate.step'].map((f) => ({ file: f, bytes: statSync(join(OUT, f)).size, mB: +(statSync(join(OUT, f)).size / 1048576).toFixed(2) }));
  row({ generated: sizes, triangles: { stl: big.tris.length, '3mf': fine.tris.length }, holes: tools.length, label: String(label) });
}
