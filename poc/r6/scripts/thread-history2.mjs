// R6-00: does cut history label the groove's faces when the groove's hashes are passed too?
import { initKernel, V, row } from './common.mjs';
const { kernel: k } = await initKernel();
const MAXINT = 2147483647;
const g = { pitch: 1, length: 12, coverRadius: 3, rootRadius: 2.38657, coverHalfWidth: 0.4375, rootHalfWidth: 0.125 };
const groove = k.threadGroove(V([0, 0, 0]), V([0, 0, 1]), g);
const rod = k.makeCylinder(3, 12);
const hr = k.subShapeHashes(rod, 'face', MAXINT);
const hg = k.subShapeHashes(groove, 'face', MAXINT);
for (const [label, hashes] of [['rodOnly', hr], ['rodPlusGroove', [...hr, ...hg]]]) {
  const h = k.cutWithHistory(rod, groove, hashes, MAXINT);
  const count = (arr) => arr.reduce((s, _v, i) => s, 0);
  const res = k.getSubShapes(h.result, 'face').length;
  row({ case: label, resultFaces: res, inputHashes: hashes.length, modifiedLen: h.modifiedIndexed.length, generatedLen: h.generatedIndexed.length, deletedLen: h.deletedIndexed.length, inputShapes: h.inputShapes, modified: h.modifiedIndexed, deleted: h.deletedIndexed, generated: h.generatedIndexed, firstShape: h.firstShapeIndexed, lastShape: h.lastShapeIndexed });
}
