import { chain, layout, initialValues, maxAbs } from '../src/model.ts';
import { solveLM, residualVector } from '../src/lm-solver.ts';
const sk = chain(100, false);
const lay = layout(sk);
let v = solveLM(sk, lay, initialValues(sk, lay)).v;
const ix = lay.px.get('p50')!;
const t50 = sk.truth!.p50;
const target = [t50[0] + 30, t50[1] - 20];
const start = [v[ix], v[ix + 1]];
console.log('start', start, 'target', target, 'hard max', maxAbs(residualVector(sk, lay, v).F));
for (let k = 1; k <= 20; k++) {
  const tx = start[0] + ((target[0] - start[0]) * k) / 20;
  const ty = start[1] + ((target[1] - start[1]) * k) / 20;
  const r = solveLM(sk, lay, v, { drag: [{ index: ix, target: tx, weight: 1 }, { index: ix + 1, target: ty, weight: 1 }] });
  v = r.v;
  const hard = maxAbs(residualVector(sk, lay, v).F);
  console.log(k, 'it', r.iterations, 'conv', r.converged, 'hard', hard.toExponential(2), 'p50', v[ix].toFixed(3), v[ix + 1].toFixed(3), 'tgt', tx.toFixed(3), ty.toFixed(3));
}
