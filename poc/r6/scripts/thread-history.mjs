// R6-00: which face of the threaded rod comes from which input face, using occt-wasm cut history (ADR-012 naming).
import { initKernel, V, row } from './common.mjs';
const { kernel: k } = await initKernel();
const MAXINT = 2147483647;
const P = 1, d = 6, L = 12;
const g = { pitch: P, length: L, coverRadius: 3, rootRadius: 2.38657, coverHalfWidth: 0.4375, rootHalfWidth: 0.125 };
const groove = k.threadGroove(V([0, 0, 0]), V([0, 0, 1]), g);
const rod = k.makeCylinder(3, L);
const rodFaces = k.getSubShapes(rod, 'face');
const rodHashes = k.subShapeHashes(rod, 'face', MAXINT);
const t0 = performance.now();
const h = k.cutWithHistory(rod, groove, rodHashes, MAXINT);
const ms = +(performance.now() - t0).toFixed(1);
const res = k.getSubShapes(h.result, 'face');
row({
  case: 'M6x1.external.cutWithHistory', ms, resultFaces: res.length, rodFaces: rodFaces.length,
  modified: h.modifiedIndexed.length, generatedIndexed: h.generatedIndexed.length, deleted: h.deletedIndexed.length,
  modifiedIndexedHead: h.modifiedIndexed.slice(0, 10), deletedIndexed: h.deletedIndexed, firstShapeIndexed: h.firstShapeIndexed, lastShapeIndexed: h.lastShapeIndexed, resultCounts: h.resultCounts, inputShapes: h.inputShapes, edgeModifiedIndexed: h.edgeModifiedIndexed, edgeGeneratedIndexed: h.edgeGeneratedIndexed,
  rodHashesCount: rodHashes.length,
  modifiedGroupsNote: 'modifiedIndexed is [input, face, count, kind, position x count]',
});
