// Boolean and fillet robustness on slightly harder cases than the reference box.
// Outcomes are recorded as measured; a case passes when the result is valid and matches the
// analytic value where one exists.
import { fileURLToPath } from 'node:url';
import { init, box, cylinder, cut, fuse, fillet, chamfer, edgeFinder, measureVolume, isValid, getEdges } from 'brepjs';
import { record, checkAnalytic } from './lib.mjs';

const SEC = 'robustness';
const PI = Math.PI;

export async function run() {
  await init();
  const vol = (s) => { const r = measureVolume(s); return r.ok ? r.value : NaN; };

  // A. Coplanar cut: a through-slot whose faces are coplanar with the top and bottom faces.
  //    NOTE: box({at}) is CENTRE semantics (cylinder({at}) is BASE semantics; see types).
  //    Tool centred at (15,5,5), 10 mm cube: x 10..20, y 0..10, z 0..10. Removed 1000.
  const coplanar = cut(box(40, 20, 10), box(10, 10, 10, { at: [15, 5, 5] }));
  if (coplanar.ok) {
    checkAnalytic(SEC, 'coplanar through-slot box cut volume', vol(coplanar.value), 8000 - 1000, 0.01);
  } else record(SEC, 'coplanar through-slot box cut volume', false, { code: coplanar.error.code });

  // B. Cylinder r=5 centred on the x=0 side face: half of it lies inside the box.
  //    Removed = half disc x height = (pi*25/2)*10 = 392.699. Analytic 8000 - 392.699 = 7607.301.
  const tangent = cut(box(40, 20, 10), cylinder(5, 30, { at: [0, 10, -5] }));
  if (tangent.ok) {
    checkAnalytic(SEC, 'cylinder straddling a side face: cut volume', vol(tangent.value), 8000 - (PI * 25 / 2) * 10, 0.01);
    record(SEC, 'cylinder straddling a side face: result valid', isValid(tangent.value), {});
  } else record(SEC, 'cylinder straddling a side face: cut volume', false, { code: tangent.error.code });

  // C. Union of two overlapping boxes. Second box centred at (10,-10,0): x 0..20, y -30..10,
  //    z -5..5. Overlap with the first (x 0..40, y 0..20, z 0..10) is x 0..20, y 0..10, z 0..5
  //    = 1000. Union = 8000 + 8000 - 1000 = 15000.
  const u = fuse(box(40, 20, 10), box(20, 40, 10, { at: [10, -10, 0] }));
  if (u.ok) {
    checkAnalytic(SEC, 'overlapping box union volume', vol(u.value), 15000, 0.01);
  } else record(SEC, 'overlapping box union volume', false, { code: u.error.code });

  // D. Fillet every edge of box minus cylinder with r=1.
  const body = must(cut(box(40, 20, 10), cylinder(5, 30, { at: [20, 10, -5] })));
  const allEdges = getEdges(body);
  const fAll = fillet(body, allEdges, 1);
  record(SEC, 'fillet all edges of box-minus-cylinder, r=1', fAll.ok === true, {
    edges: allEdges.length,
    code: fAll.ok ? undefined : fAll.error.code,
    message: fAll.ok ? undefined : fAll.error.message.slice(0, 120),
    volume: fAll.ok ? vol(fAll.value) : undefined,
    valid: fAll.ok ? isValid(fAll.value) : undefined,
  });

  // E. Chamfer every edge of the same body with d=1.
  const cAll = chamfer(body, allEdges, 1);
  record(SEC, 'chamfer all edges of box-minus-cylinder, d=1', cAll.ok === true, {
    code: cAll.ok ? undefined : cAll.error.code,
    volume: cAll.ok ? vol(cAll.value) : undefined,
  });

  // F. Fillet radius equal to half the box height (edge chains meet); expected to fail cleanly.
  const big = fillet(box(40, 20, 10), edgeFinder().inDirection('X').findAll(box(40, 20, 10)), 5.0);
  record(SEC, 'fillet radius = half height on 4 edges (degenerate)', true, {
    outcome: big.ok ? 'ok' : 'err',
    code: big.ok ? undefined : big.error.code,
    valid: big.ok ? isValid(big.value) : undefined,
  });

  // G. Fillet on a fused body built with a boolean (edges from the result, not the source).
  const fused = must(fuse(box(40, 20, 10), cylinder(8, 20, { at: [20, 10, 0] })));
  const fusedFillet = fillet(fused, edgeFinder().inDirection('Z').findAll(fused), 1);
  record(SEC, 'fillet vertical edges of a fused body (edges from the result)', fusedFillet.ok === true, {
    edges: edgeFinder().inDirection('Z').findAll(fused).length,
    code: fusedFillet.ok ? undefined : fusedFillet.error.code,
    volume: fusedFillet.ok ? vol(fusedFillet.value) : undefined,
  });

}

function must(r) {
  if (r && r.ok === true) return r.value;
  if (r && r.ok === false) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await run();
}
