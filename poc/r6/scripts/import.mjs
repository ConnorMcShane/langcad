// R6-00 experiment 3: import of STEP, STL and 3MF (as mesh). Run one part at a time:
//   node scripts/import.mjs step-small | step-big | stl | 3mf | fingerprints
// The 5 MB files come from scripts/gen-5mb.mjs (scratch folder, not in the repo).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { initKernel, V, summary, row } from './common.mjs';

const DATA = '/private/tmp/claude-501/s/468759476169/scratchpad/r6-00';
const what = process.argv[2] ?? 'step-small';
const { kernel: k } = await initKernel();
const rss = () => +(process.memoryUsage().rss / 1048576).toFixed(1);
const ms = (t0) => +(performance.now() - t0).toFixed(1);

/** Stable-ish face key: surface class, area, centre of mass (rounded). Same file -> same keys. */
function faceKeys(shape) {
  const faces = k.getSubShapes(shape, 'face');
  return faces.map((f) => {
    const c = k.getSurfaceCenterOfMass(f);
    return `${k.surfaceType(f)}|${k.getSurfaceArea(f).toFixed(3)}|${c.x.toFixed(2)},${c.y.toFixed(2)},${c.z.toFixed(2)}`;
  });
}
function matchFraction(a, b) {
  const counts = new Map();
  for (const x of b) counts.set(x, (counts.get(x) ?? 0) + 1);
  let hit = 0;
  for (const x of a) { const c = counts.get(x) ?? 0; if (c > 0) { hit++; counts.set(x, c - 1); } }
  return +(hit / a.length).toFixed(5);
}

/** Probe operations on an imported body: measure, sketch plane on a flat face, cut and fuse with a box. */
function operations(label, body, probeAt = null) {
  const out = { label };
  let t = performance.now();
  out.bbox = (() => { const b = k.getBoundingBox(body, { precise: false }); return [b.xmin, b.ymin, b.zmin, b.xmax, b.ymax, b.zmax].map((v) => +v.toFixed(3)); })();
  out.boundsMs = ms(t);
  t = performance.now(); out.volume = +k.getVolume(body).toFixed(3); out.volumeMs = ms(t);
  t = performance.now(); out.valid = k.isValid(body); out.validMs = ms(t);
  t = performance.now();
  const faces = k.getSubShapes(body, 'face');
  out.faces = faces.length; out.facesMs = ms(t);
  // Flat face for a sketch: a face whose surface is a plane with the largest area, normal +Z.
  t = performance.now();
  let best = null, bestA = -1;
  for (const f of faces) { if (k.surfaceType(f) !== 'plane') continue; const a = k.getSurfaceArea(f); if (a > bestA) { bestA = a; best = f; } }
  out.planarFaceFound = best !== null; out.planarFaceArea = +bestA.toFixed(3);
  if (best) { const n = k.surfaceNormal(best, 0, 0); out.planarNormal = [n.x, n.y, n.z].map((v) => +v.toFixed(3)); }
  out.sketchFaceMs = ms(t);
  // Cut and fuse with a box placed across the body centre
  const bb = k.getBoundingBox(body, { precise: false });
  // probeAt: a point where the box must cut material (torus tube, for the mesh). Default: the bounds centre.
  const [cx, cy, cz] = probeAt ?? [(bb.xmin + bb.xmax) / 2, (bb.ymin + bb.ymax) / 2, (bb.zmin + bb.zmax) / 2];
  const box = k.translate(k.makeBox(4, 4, 4), cx - 2, cy - 2, cz - 2);
  try { t = performance.now(); const c = k.cut(body, box); out.cutMs = ms(t); out.cutValid = k.isValid(c); out.cutVolume = +k.getVolume(c).toFixed(3); } catch (e) { out.cutError = String(e.message ?? e); }
  try { t = performance.now(); const u = k.fuse(body, box); out.fuseMs = ms(t); out.fuseValid = k.isValid(u); out.fuseVolume = +k.getVolume(u).toFixed(3); } catch (e) { out.fuseError = String(e.message ?? e); }
  return out;
}

if (what === 'step-small') {
  // Three named, coloured parts in one STEP file, with units mm and inch.
  const mk = () => {
    const doc = k.createXCAFDocument();
    doc.addShape(k.makeBox(10, 20, 30), { name: 'Body A', color: [0.9, 0.1, 0.1] });
    doc.addShape(k.translate(k.makeCylinder(5, 20), 50, 0, 0), { name: 'Pin', color: [0.1, 0.2, 0.9] });
    doc.addShape(k.translate(k.makeSphere(8), 100, 0, 0), { name: 'Ball', color: [0.5, 0.5, 0.5] });
    return doc;
  };
  const textMM = mk().exportSTEP({ unit: 'mm' });
  writeFileSync(join(DATA, 'parts-mm.step'), textMM);
  const textIn = mk().exportSTEP({ unit: 'inch' });
  writeFileSync(join(DATA, 'parts-inch.step'), textIn);
  row({ probe: 'STEP header units', mmHasMillimetre: /SI_UNIT\(\.MILLI\.,\.METRE\.\)/.test(textMM), inchHasInch: /CONVERSION_BASED_UNIT|INCH/i.test(textIn), mmBytes: textMM.length, inchBytes: textIn.length });
  for (const [f, text] of [['mm', textMM], ['inch', textIn]]) {
    const t0 = performance.now();
    const doc = k.createXCAFDocument && null;
    const x = k.importXCAFFromSTEP(text);
    const xms = ms(t0);
    const roots = x.getRoots();
    const parts = roots.map((r) => {
      const info = x.getLabelInfo(r);
      const sh = info.shapeHandle;
      const bb = sh ? k.getBoundingBox(sh, { precise: false }) : null;
      return { name: info.name, color: info.hasColor ? info.color.map((v) => +v.toFixed(3)) : null, solids: sh ? k.getSubShapes(sh, 'solid').length : 0, bbox: bb ? [bb.xmin, bb.xmax].map((v) => +v.toFixed(2)) : null, volume: sh ? +k.getVolume(sh).toFixed(2) : null };
    });
    row({ probe: `importXCAFFromSTEP.${f}`, ms: xms, roots: roots.length, parts, documentUnit: 'not exposed by getter (unknown)' });
    const t1 = performance.now();
    const plain = k.importStep(text);
    row({ probe: `importStep.${f}`, ms: ms(t1), solids: k.getSubShapes(plain, 'solid').length, bbox: (() => { const b = k.getBoundingBox(plain, { precise: false }); return [b.xmin, b.xmax, b.ymin, b.ymax].map((v) => +v.toFixed(2)); })(), volume: +k.getVolume(plain).toFixed(2) });
  }
}

if (what === 'step-big') {
  const text = readFileSync(join(DATA, 'plate.step'), 'utf8');
  row({ probe: 'file', bytes: text.length, mB: +(text.length / 1048576).toFixed(2), rssBefore: rss() });
  let t0 = performance.now();
  const x = k.importXCAFFromSTEP(text);
  const xms = ms(t0);
  row({ probe: 'importXCAFFromSTEP', ms: xms, roots: x.getRoots().length, names: x.getRoots().map((r) => x.getLabelInfo(r).name) });
  t0 = performance.now();
  const body = k.importStep(text);
  row({ probe: 'importStep', ms: ms(t0), rssAfter: rss() });
  const op = operations('plate', body);
  row(op);
  // Re-import the same text: are the keys the same?
  const keysA = faceKeys(body);
  const body2 = k.importStep(text);
  const keysB = faceKeys(body2);
  row({ probe: 'naming.sameFileTwice', faces: keysA.length, matchFraction: matchFraction(keysA, keysB) });
  // Changed model: one more hole. Count faces whose key survives.
  const hole = k.translate(k.makeCylinder(1.5, 20), 1, 1, -6);
  const bigger = k.cut(body2, hole);
  const keysC = faceKeys(bigger);
  row({ probe: 'naming.oneMoreHole', facesBefore: keysA.length, facesAfter: keysC.length, matchFraction: matchFraction(keysA, keysC) });
  // Round trip: export then import again.
  t0 = performance.now();
  const back = k.exportStep(body2);
  row({ probe: 'exportStep.roundtrip', ms: ms(t0), bytes: back.length });
}

if (what === 'stl') {
  const bytes = new Uint8Array(readFileSync(join(DATA, 'torus.stl')));
  row({ probe: 'file', bytes: bytes.length, mB: +(bytes.length / 1048576).toFixed(2), triangles: (bytes.length - 84) / 50, rssBefore: rss() });
  let t0 = performance.now();
  const body = k.importStl(bytes);
  row({ probe: 'importStl', ms: ms(t0), rssAfter: rss(), solids: k.getSubShapes(body, 'solid').length, shells: k.getSubShapes(body, 'shell').length, shapeType: k.getShapeType(body) });
  const op = operations('stl', body, [30, 0, 0]);   // the torus tube, not the hole
  row(op);
  t0 = performance.now();
  const keysA = faceKeys(body);
  row({ probe: 'faceKeys', ms: ms(t0), n: keysA.length });
  const body2 = k.importStl(bytes);
  row({ probe: 'naming.sameFileTwice', matchFraction: matchFraction(keysA, faceKeys(body2)) });
}

if (what === '3mf') {
  const z = readFileSync(join(DATA, 'torus.3mf'));
  let t0 = performance.now();
  // Minimal ZIP reader: end of central directory, then each entry (deflate or stored).
  let eocd = -1;
  for (let i = z.length - 22; i >= 0; i--) if (z.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  const count = z.readUInt16LE(eocd + 10);
  let p = z.readUInt32LE(eocd + 16);
  const entries = {};
  for (let e = 0; e < count; e++) {
    const method = z.readUInt16LE(p + 10), csize = z.readUInt32LE(p + 20), nlen = z.readUInt16LE(p + 28), xlen = z.readUInt16LE(p + 30), clen = z.readUInt16LE(p + 32);
    const loff = z.readUInt32LE(p + 42);
    const name = z.toString('utf8', p + 46, p + 46 + nlen);
    const lnl = z.readUInt16LE(loff + 26), lxl = z.readUInt16LE(loff + 28);
    const data = z.subarray(loff + 30 + lnl + lxl, loff + 30 + lnl + lxl + csize);
    entries[name] = method === 8 ? inflateRawSync(data) : Buffer.from(data);
    p += 46 + nlen + xlen + clen;
  }
  const tZip = ms(t0);
  t0 = performance.now();
  const xml = entries['3D/3dmodel.model'].toString('utf8');
  const unit = (xml.match(/<model[^>]*unit="([^"]+)"/) ?? [])[1];
  const verts = [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => [+m[1], +m[2], +m[3]]);
  const tris = [...xml.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].map((m) => [+m[1], +m[2], +m[3]]);
  const tXml = ms(t0);
  // Binary STL from the triangles, then the STL path. (occt-wasm reads no 3MF.)
  t0 = performance.now();
  const T = tris.length;
  const buf = Buffer.alloc(84 + 50 * T);
  buf.writeUInt32LE(T, 80);
  let o = 84;
  for (const [a, b, c] of tris) {
    const A = verts[a], B = verts[b], C = verts[c];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const L = Math.hypot(...n) || 1; n = n.map((x) => x / L);
    for (const x of [...n, ...A, ...B, ...C]) { buf.writeFloatLE(x, o); o += 4; }
    o += 2;
  }
  const tBuild = ms(t0);
  t0 = performance.now();
  const body = k.importStl(new Uint8Array(buf));
  row({ probe: '3mf.import', zipMs: tZip, xmlParseMs: tXml, buildStlMs: tBuild, importStlMs: ms(t0), entries: Object.keys(entries), unit, vertices: verts.length, triangles: T, zipBytes: z.length, rssAfter: rss() });
  // Trimmed by default: the STL run already showed that booleans on a face set do nothing or fail.
  // FULL=1 runs the complete operation list (slow: several minutes on the loaded machine).
  if (process.env.FULL === '1') row(operations('3mf', body, [30, 0, 0]));
  else {
    let t1 = performance.now();
    const bb = k.getBoundingBox(body, { precise: false });
    row({ probe: '3mf.bounds', ms: ms(t1), bbox: [bb.xmin, bb.xmax, bb.ymin, bb.ymax, bb.zmin, bb.zmax].map((v) => +v.toFixed(3)) });
    t1 = performance.now(); const vol = k.getVolume(body); row({ probe: '3mf.volume', ms: ms(t1), volume: +vol.toFixed(3) });
    t1 = performance.now(); const valid = k.isValid(body); row({ probe: '3mf.isValid', ms: ms(t1), valid });
    t1 = performance.now(); const nf = k.getSubShapes(body, 'face').length; row({ probe: '3mf.faces', ms: ms(t1), faces: nf, solids: k.getSubShapes(body, 'solid').length, shapeType: k.getShapeType(body) });
    row({ probe: '3mf.rss', rssMB: rss() });
  }
}

if (what === 'fingerprints') {
  // Fingerprint-based naming on the small STEP file: same file twice, and a changed model.
  const text = readFileSync(join(DATA, 'parts-mm.step'), 'utf8');
  const a = k.importStep(text), b = k.importStep(text);
  row({ probe: 'small.sameFile', match: matchFraction(faceKeys(a), faceKeys(b)), faces: faceKeys(a).length });
}
