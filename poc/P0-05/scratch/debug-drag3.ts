import { chain, layout, initialValues, maxAbs } from '../src/model.ts';
import { solveLM, residualVector } from '../src/lm-solver.ts';
const sk = chain(100, false);
const lay = layout(sk);
const ix = lay.px.get('p50')!;
const t50 = sk.truth!.p50;
const target = [t50[0] + 30, t50[1] - 20];
for (const frames of [20, 60, 200]) {
  let v = solveLM(sk, lay, initialValues(sk, lay)).v;
  const start = [v[ix], v[ix + 1]];
  let totalIt = 0, maxHard = 0, fails = 0, tms = 0;
  for (let k = 1; k <= frames; k++) {
    const tx = start[0] + ((target[0] - start[0]) * k) / frames;
    const ty = start[1] + ((target[1] - start[1]) * k) / frames;
    const r = solveLM(sk, lay, v, { drag: [{ index: ix, target: tx, weight: 1 }, { index: ix + 1, target: ty, weight: 1 }] });
    v = r.v; totalIt += r.iterations; tms += r.timeMs;
    if (!r.converged) fails++;
    maxHard = Math.max(maxHard, maxAbs(residualVector(sk, lay, v).F));
  }
  const err = Math.hypot(v[ix] - target[0], v[ix + 1] - target[1]);
  console.log({ frames, totalIt, fails, maxHardDuringDrag: maxHard, finalErr: err, totalMs: Math.round(tms) });
}
