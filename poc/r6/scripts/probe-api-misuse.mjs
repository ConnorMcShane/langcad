// Documents a silent failure: passing a Vec3 object where translate expects three numbers.
import { initKernel, V, row } from './common.mjs';
const { kernel: k } = await initKernel();
const b = k.makeBox(10, 10, 10);
const bad = k.translate(b, V([5, 0, 0]));
const good = k.translate(b, 5, 0, 0);
const bbBad = k.getBoundingBox(bad), bbGood = k.getBoundingBox(good);
row({ probe: 'translate(shape, Vec3 object)', bbox: [bbBad.xmin, bbBad.xmax].map(String), valid: k.isValid(bad), note: 'expected numbers dx,dy,dz' });
row({ probe: 'translate(shape, 5, 0, 0)', bbox: [bbGood.xmin, bbGood.xmax], valid: k.isValid(good) });
// Array form of a point given to makeLineEdge: silent NaN length
row({ probe: 'makeLineEdge(array)', length: k.getLength(k.makeLineEdge([0, 0, 0], [0, 0, 50])) });
