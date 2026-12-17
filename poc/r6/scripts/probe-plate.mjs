import { initKernel, V, summary, row } from './common.mjs';
const { kernel: k } = await initKernel();
const n = Number(process.argv[2] ?? 200);
const side = Math.ceil(Math.sqrt(n));
const plate = k.makeBox(side * 6 + 4, side * 6 + 4, 8);
const tools = [];
for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) { if (tools.length >= n) break; tools.push(k.translate(k.makeCylinder(1.5, 20), V([2 + i * 6 + 3, 2 + j * 6 + 3, -6]))); }
const comp = k.makeCompound(tools);
let t0 = performance.now();
const cut = k.cut(plate, comp);
row({ method: 'cut(plate, compound)', n, ms: Math.round(performance.now() - t0), ...summary(k, cut) });
