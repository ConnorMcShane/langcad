// P0-01 occt-wasm: face history probe for cutWithHistory and filletWithHistory.
// Observed (see results/occt-wasm-history.txt): the flat hash lists include small integers (1, 2)
// that are not result face hashes; the positional *Indexed lists name the box top and bottom faces
// as modified and 4 generated faces; the side faces are not listed. Whether "not listed" means
// "unchanged" is inferred from OCCT semantics, not documented by occt-wasm.
import { OcctKernel } from 'occt-wasm';
const UPPER = 2 ** 31 - 1;
const k = await OcctKernel.init();
const unwrap = (s) => (k.isSolid(s) ? s : k.getSubShapes(s, 'solid')[0]);
const faces = (s) => k.getSubShapes(s, 'face');
const hashesOf = (s) => k.subShapeHashes(s, 'face', UPPER);

// Box 20x20x10 with a through-hole r=4.
const box = k.makeBox(20, 20, 10);
const boxFaceHashes = hashesOf(box);
const cyl = k.translate(k.makeCylinder(4, 12), 10, 10, -1);
const ev = k.cutWithHistory(box, cyl, boxFaceHashes, UPPER);
const res = unwrap(ev.result);
const resFaceHashes = new Set(hashesOf(res));
const names = (arr) => arr.map((h) => ({ hash: h, inResult: resFaceHashes.has(h) }));
console.log('input box face hashes', boxFaceHashes.length, boxFaceHashes);
console.log('cut EvolutionData keys', Object.keys(ev));
console.log('modified', ev.modified.length, 'generated', ev.generated.length, 'deleted', ev.deleted.length);
console.log('modified hashes present in result:', names(ev.modified));
console.log('generated hashes present in result:', names(ev.generated));
console.log('result face count', resFaceHashes.size, 'result face hashes', [...resFaceHashes]);
console.log('inputShapes', ev.inputShapes, 'resultCounts', ev.resultCounts);

// Fillet a vertical outer edge with history on the cut result (fresh inputs).
const cutFaceHashes = hashesOf(res);
const vertical = k.getSubShapes(res, 'edge').filter((e) => {
  const b = k.getBoundingBox(e);
  return Math.abs(b.xmax - b.xmin) < 1e-6 && Math.abs(b.ymax - b.ymin) < 1e-6 && Math.abs(b.zmax - b.zmin - 10) < 1e-6 && (b.xmin === 0 || b.xmin === 20) && (b.ymin === 0 || b.ymin === 20);
});
const fev = k.filletWithHistory(res, [vertical[0]], 2, cutFaceHashes, UPPER);
const fres = unwrap(fev.result);
const fFaces = new Set(hashesOf(fres));
console.log('fillet 1 edge: modified', fev.modified.length, 'generated', fev.generated.length, 'deleted', fev.deleted.length,
  'generated present', fev.generated.filter((h) => fFaces.has(h)).length, '/', fev.generated.length);
console.log('fillet edgeGenerated', fev.edgeGenerated.length, 'edgeDeleted', fev.edgeDeleted.length);

// Stability of face hashes across kernel instances (persistent-reference question).
const k2 = await OcctKernel.init();
const hA = k2.subShapeHashes(k2.makeBox(20, 20, 10), 'face', UPPER);
k2[Symbol.dispose]();
const k3 = await OcctKernel.init();
const hB = k3.subShapeHashes(k3.makeBox(20, 20, 10), 'face', UPPER);
console.log('box face hashes equal across two kernel instances:', JSON.stringify(hA) === JSON.stringify(hB), hA, hB);
k3[Symbol.dispose]();
k[Symbol.dispose]();
