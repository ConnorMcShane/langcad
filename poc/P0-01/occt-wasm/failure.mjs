// P0-01 failure-mode probe: fillet radius larger than the 10 mm box height (must fail).
import { OcctKernel } from 'occt-wasm';
const k = await OcctKernel.init();
const box = k.makeBox(20, 20, 10);
const edges = k.getSubShapes(box, 'edge').filter((e) => { const b = k.getBoundingBox(e); return Math.abs(b.zmax - b.zmin - 10) < 1e-6; });
try {
  const r = k.fillet(box, edges, 11);
  console.log('returned a shape, volume', k.getVolume(r), '(unexpected)');
} catch (e) {
  console.log('threw', e.constructor.name, 'code=', e.code, 'operation=', e.operation, 'message=', e.message.slice(0, 120));
}
// Still usable afterwards?
console.log('kernel still usable, box volume', k.getVolume(k.makeBox(1, 2, 3)));
k[Symbol.dispose]();
