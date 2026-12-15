// P0-08 probe: decode occt-wasm 5.27.0 history (EvolutionData) against known geometry.
// Settles the question "can the positional *Indexed lists be decoded?" for the fillet case,
// and records what the boolean-generated list looks like, which we could not decode.
import { OcctKernel } from 'occt-wasm';

const UPPER = 2 ** 31 - 1;
const k = await OcctKernel.init();
const faceBox = (s, i) => {
  const b = k.getBoundingBox(s);
  return [b.xmin, b.xmax, b.ymin, b.ymax, b.zmin, b.zmax];
};

// 1. Fillet of one vertical edge at x=20, y=20 on a 20 x 20 x 10 box.
const box = k.makeBox(20, 20, 10);
const edges = k.getSubShapes(box, 'edge');
const edgeIndex = edges.findIndex((e) => {
  const b = k.getBoundingBox(e);
  return Math.abs(b.zmax - b.zmin - 10) < 1e-6 && b.xmin === 20 && b.ymin === 20;
});
const inFaces = k.getSubShapes(box, 'face');
const ev = k.filletWithHistory(box, [edges[edgeIndex]], 2, k.subShapeHashes(box, 'face', UPPER), UPPER);
const resFaces = k.getSubShapes(ev.result, 'face');

// Decode [input, subshape, count, kind, position...] records, kind 4 = face, 6 = edge.
function decode(flat) {
  const out = [];
  for (let i = 0; i < flat.length; ) {
    const [input, sub, count, kind] = flat.slice(i, i + 4);
    out.push({ input, sub, kind, positions: flat.slice(i + 4, i + 4 + count) });
    i += 4 + count;
  }
  return out;
}

console.log('FILLET input face bboxes:');
inFaces.forEach((f, i) => console.log(' in face', i, faceBox(f).join(' ')));
console.log('FILLET result face bboxes:');
resFaces.forEach((f, i) => console.log(' res face', i, faceBox(f).join(' ')));
console.log('modifiedIndexed decoded:', JSON.stringify(decode(ev.modifiedIndexed)));
console.log('edgeGeneratedIndexed decoded:', JSON.stringify(decode(ev.edgeGeneratedIndexed)));
console.log('generated (face) indexed:', JSON.stringify(ev.generatedIndexed), '(empty expected: fillet generates from edges)');
console.log('hash list "modified" (first 6 numbers):', JSON.stringify(ev.modified.slice(0, 6)), '(contains placeholder values such as 1 and 2)');

// 2. Boolean cut: the generated list did not decode with the same layout. Print it raw.
const box2 = k.makeBox(20, 20, 10);
const cyl = k.translate(k.makeCylinder(4, 12), 10, 10, -1);
const cut = k.cutWithHistory(box2, cyl, k.subShapeHashes(box2, 'face', UPPER), UPPER);
console.log('CUT modifiedIndexed decoded:', JSON.stringify(decode(cut.modifiedIndexed)));
console.log('CUT generatedIndexed raw:', JSON.stringify(cut.generatedIndexed), '(decode not established)');
console.log('CUT result face count', k.getSubShapes(cut.result, 'face').length, 'inputShapes', JSON.stringify(cut.inputShapes));
k[Symbol.dispose]();
