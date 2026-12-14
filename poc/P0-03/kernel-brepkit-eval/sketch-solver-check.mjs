// P0-03 evaluation: brepjs exposes a 2D constraint-sketch capability only through the brepkit
// adapter. This script calls brepkit-wasm's sketch API directly to see what it solves.
// brepkit-wasm is AGPL-3.0-only; this package is evaluation-only and is not for distribution.
import { BrepKernel } from 'brepkit-wasm';

const kernel = new BrepKernel();
const out = { checks: [] };

function solveRect({ extraDistance = null, dropOne = null, initial = 'close' } = {}) {
  const s = kernel.sketchNew();
  const init = initial === 'close'
    ? [[0, 0], [35, 2], [38, 17], [2, 18]]
    : [[0, 0], [50, 5], [45, 30], [-5, 25]];
  const p0 = kernel.sketchAddPoint(s, ...init[0], true);
  const p1 = kernel.sketchAddPoint(s, ...init[1], false);
  const p2 = kernel.sketchAddPoint(s, ...init[2], false);
  const p3 = kernel.sketchAddPoint(s, ...init[3], false);
  const cons = [
    { type: 'horizontal', p1: p0, p2: p1 },
    { type: 'vertical', p1: p1, p2: p2 },
    { type: 'horizontal', p1: p3, p2: p2 },
    { type: 'vertical', p1: p0, p2: p3 },
    { type: 'distance', p1: p0, p2: p1, value: 40 },
    { type: 'distance', p1: p1, p2: p2, value: 20 },
  ];
  const kept = cons.filter((_, i) => i !== dropOne);
  for (const c of kept) kernel.sketchAddConstraint(s, JSON.stringify(c));
  if (extraDistance !== null) kernel.sketchAddConstraint(s, JSON.stringify({ type: 'distance', p1: p0, p2: p2, value: extraDistance }));
  const dof = JSON.parse(kernel.sketchDof(s));
  const solved = JSON.parse(kernel.sketchSolve(s, 200, 1e-10));
  return { dof, converged: solved.converged, iterations: solved.iterations, maxResidual: solved.maxResidual, points: solved.points };
}

const full = solveRect();
out.checks.push({ name: 'fully constrained rectangle (4 pts, 6 constraints + fixed origin)', ...full });
const underDrop = solveRect({ dropOne: 5 });
out.checks.push({ name: 'drop the width distance (under-constrained)', ...underDrop });
const over = solveRect({ extraDistance: 45 });
out.checks.push({ name: 'add conflicting diagonal distance 45 (over-constrained, inconsistent)', ...over });
const fromFar = solveRect({ initial: 'far' });
out.checks.push({ name: 'fully constrained, far initial guess (convergence)', ...fromFar });

// Expected: full: dof 0, points (40,0),(40,20),(0,20) (index 1,2,3). Conflicting: converged false or residual > tol.
const expectPts = [[0, 0], [40, 0], [40, 20], [0, 20]];
const ptErr = Math.max(...full.points.map((p, i) => Math.hypot(p[0] - expectPts[i][0], p[1] - expectPts[i][1])));
out.fullMaxPointErr = ptErr;
console.log(JSON.stringify(out, null, 1));
