import { initKernel, polyWire, rectWire, V, row } from './common.mjs';
const { kernel: k } = await initKernel();
const prof = rectWire(k, [0, 0, 0], [0, 1, 0], [0, 0, 1], 10, 5);
const spine = polyWire(k, [[0, 0, 0], [50, 0, 0], [50, 50, 0]]);
const h = k.sweepWithHistory(prof, spine, [], 2147483647, { transitionMode: 2 });
row({ spineGeneratedIndexed: h.spineGeneratedIndexed, generatedIndexed: h.generatedIndexed, modifiedIndexed: h.modifiedIndexed, deletedIndexed: h.deletedIndexed, firstShapeIndexed: h.firstShapeIndexed, lastShapeIndexed: h.lastShapeIndexed, resultCounts: h.resultCounts, inputShapes: h.inputShapes, edgeGeneratedIndexed: h.edgeGeneratedIndexed.length });
const faces = k.getSubShapes(h.result, 'face');
faces.forEach((f, i) => { const bb = k.getBoundingBox(f); const c = k.getCenterOfMass(f); row({ face: i, area: +k.getSurfaceArea(f).toFixed(2), type: k.surfaceType(f), com: [c.x, c.y, c.z].map((v) => +v.toFixed(1)) }); });
