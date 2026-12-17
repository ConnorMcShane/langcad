import { initKernel, rectWire, row } from './common.mjs';
const { kernel: k } = await initKernel();
const sec = (w, d, z) => rectWire(k, [0, 0, z], [1, 0, 0], [0, 1, 0], w, d);
const wires = [sec(40, 20, 0), sec(60, 30, 20), sec(40, 20, 40)];
for (const ruled of [true, false]) {
  const h = k.loftWithHistory(wires, true, ruled, [], 2147483647);
  row({ ruled, resultCounts: h.resultCounts, inputShapes: h.inputShapes, firstShapeIndexed: h.firstShapeIndexed, lastShapeIndexed: h.lastShapeIndexed, generatedIndexed: h.generatedIndexed, edgeGeneratedIndexed: h.edgeGeneratedIndexed, spineGeneratedIndexed: h.spineGeneratedIndexed });
}
