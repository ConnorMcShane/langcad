import { chain, layout, initialValues, maxAbs } from '../src/model.ts';
import { solveLM, residualVector } from '../src/lm-solver.ts';
const sk = chain(100, false);
const lay = layout(sk);
const ix = lay.px.get('p50')!;
const t50 = sk.truth!.p50;
const target = [t50[0] + 30, t50[1] - 20];
const frames = 20;
let v = solveLM(sk, lay, initialValues(sk, lay)).v;
const start = [v[ix], v[ix + 1]];
for (let k = 1; k <= frames; k++) {
  const tx = start[0] + ((target[0] - start[0]) * k) / frames;
  const ty = start[1] + ((target[1] - start[1]) * k) / frames;
  const drag = [{ index: ix, target: tx, weight: 1 }, { index: ix + 1, target: ty, weight: 1 }];
  const r = solveLM(sk, lay, v, { drag });
  v = r.v;
  if (!r.converged) {
    // gradient of cost = 2 * J^T F (numeric, using finite difference on the full cost)
    const cost = (x: number[]) => residualVector(sk, lay, x, undefined, drag).F.reduce((s, q) => s + q * q, 0);
    const c0 = cost(v);
    let gn = 0;
    const g: number[] = [];
    for (let j = 0; j < v.length; j++) {
      const h = 1e-5;
      const vp = v.slice(); vp[j] += h; const vm = v.slice(); vm[j] -= h;
      const gj = (cost(vp) - cost(vm)) / (2 * h);
      g.push(gj); gn += gj * gj;
    }
    const top = g.map((x, j) => [Math.abs(x), j]).sort((a, b) => b[0] - a[0]).slice(0, 4);
    console.log('frame', k, 'cost', c0.toExponential(3), '|grad|', Math.sqrt(gn).toExponential(3), 'top grad idx', top.map(([a, j]) => `${lay.names[j]}=${a.toExponential(2)}`).join(' '), 'hardMax', maxAbs(residualVector(sk, lay, v).F).toExponential(2));
    break;
  }
}
