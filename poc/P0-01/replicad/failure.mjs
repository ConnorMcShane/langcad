// P0-01 failure-mode probe: fillet radius larger than the 10 mm box height (must fail).
import initOC from 'replicad-opencascadejs';
import * as r from 'replicad';
r.setOC(await initOC());
const box = r.makeBaseBox(20, 20, 10);
try {
  const f = box.fillet(11);
  console.log('returned a shape, volume', r.measureVolume(f), '(unexpected)');
} catch (e) {
  console.log('threw', e?.constructor?.name, 'message=', String(e?.message ?? e).slice(0, 160));
}
console.log('still usable, box volume', r.measureVolume(r.makeBaseBox(1, 2, 3)));
