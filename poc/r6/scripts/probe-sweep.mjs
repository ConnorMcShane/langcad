import { initKernel, polyWire, rectWire, summary, row, timed } from './common.mjs';
const { kernel: k } = await initKernel();
const Z = [0, 0, 1];
const profile = rectWire(k, [0, 0, 0], [1, 0, 0], [0, 1, 0], 10, 5);
const spine = polyWire(k, [[0, 0, 0], [0, 0, 50]]);
for (const name of ['sweep', 'pipe', 'simplePipe', 'sweepPipeShell', 'sweepOriented', 'sweepAdvanced', 'sweepFull']) {
  try {
    const { value, ms } = timed(() => {
      if (name === 'sweep') return k.sweep(profile, spine);
      if (name === 'pipe') return k.pipe(profile, spine);
      if (name === 'simplePipe') return k.simplePipe(profile, spine);
      if (name === 'sweepPipeShell') return k.sweepPipeShell(profile, spine);
      if (name === 'sweepOriented') return k.sweepOriented(profile, spine);
      if (name === 'sweepAdvanced') return k.sweepAdvanced(profile, spine);
      return k.sweepFull(profile, spine);
    });
    row({ probe: name, ms, ...summary(k, value) });
  } catch (e) { row({ probe: name, error: String(e.message ?? e), code: e.code }); }
}
// history probe
try {
  const h = k.sweepWithHistory(profile, spine, [], 2147483647);
  row({ probe: 'sweepWithHistory', modified: h.modifiedIndexed.length, generatedIndexed: h.generatedIndexed, firstShape: h.firstShapeIndexed, lastShape: h.lastShapeIndexed, spine: h.spineGeneratedIndexed });
} catch (e) { row({ probe: 'sweepWithHistory', error: String(e.message ?? e) }); }
