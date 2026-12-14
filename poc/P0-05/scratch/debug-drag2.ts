import { chain, layout, initialValues, maxAbs } from '../src/model.ts';
import { solveLM, residualVector } from '../src/lm-solver.ts';
const sk = chain(100, false);
const lay = layout(sk);
let v = solveLM(sk, lay, initialValues(sk, lay)).v;
const ix = lay.px.get('p50')!;
const t50 = sk.truth!.p50;
const target = [t50[0] + 30, t50[1] - 20];
const start = [v[ix], v[ix + 1]];
for (let k = 1; k <= 12; k++) {
  const tx = start[0] + ((target[0] - start[0]) * k) / 20;
  const ty = start[1] + ((target[1] - start[1]) * k) / 20;
  v = solveLM(sk, lay, v, { drag: [{ index: ix, target: tx, weight: 1 }, { index: ix + 1, target: ty, weight: 1 }] }).v;
}
// Now at frame 12 state. Check cost trajectory with a few iterations at a time.
const tx = start[0] + ((target[0] - start[0]) * 13) / 20;
const ty = start[1] + ((target[1] - start[1]) * 13) / 20;
const drag = [{ index: ix, target: tx, weight: 1 }, { index: ix + 1, target: ty, weight: 1 }];
for (const mi of [1, 2, 5, 10, 20, 50, 200]) {
  const r = solveLM(sk, lay, v, { drag, maxIter: mi });
  const F = residualVector(sk, lay, r.v, undefined, drag).F;
  const hard = maxAbs(residualVector(sk, lay, r.v).F);
  const drg = drag.map((d) => d.weight * (r.v[d.index] - d.target));
  console.log('maxIter', mi, 'iters', r.iterations, 'hard', hard.toExponential(3), 'dragRes', drg.map((x) => x.toExponential(3)).join(' '), 'cost', F.reduce((s, x) => s + x * x, 0).toExponential(4));
}
// Check the number of rows and where the largest hard residual rows are
const Fh = residualVector(sk, lay, v).F;
console.log('state at frame12 hard max', maxAbs(Fh));
