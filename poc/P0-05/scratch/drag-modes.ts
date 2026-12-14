import { init_planegcs_module, GcsWrapper, Algorithm, DebugMode } from '@salusoft89/planegcs';
import { chain } from '../src/model.ts';
const mod = await init_planegcs_module();
const sk = chain(100, false);
const pid = 'p50';
const t50 = sk.truth![pid];
const target = [t50[0] + 30, t50[1] - 20];
const frames = 20;
function build(temporary: boolean) {
  const w = new GcsWrapper(new mod.GcsSystem(), mod);
  w.debug_mode = DebugMode.NoDebug;
  for (const p of sk.points) w.push_primitive({ id: p.id, type: 'point', x: p.x, y: p.y, fixed: false } as never);
  for (const l of sk.lines) w.push_primitive({ id: l.id, type: 'line', p1_id: l.p1, p2_id: l.p2 } as never);
  w.push_sketch_param('dx', 0); w.push_sketch_param('dy', 0);
  for (const c of sk.constraints) {
    if (c.kind === 'fix') { w.push_primitive({ id: c.id + '#x', type: 'coordinate_x', p_id: c.p, x: c.x } as never); w.push_primitive({ id: c.id + '#y', type: 'coordinate_y', p_id: c.p, y: c.y } as never); }
    else if (c.kind === 'distance') w.push_primitive({ id: c.id, type: 'p2p_distance', p1_id: c.a, p2_id: c.b, distance: c.d } as never);
  }
  const p = sk.points.find((q) => q.id === pid)!;
  w.push_primitive({ id: '__x', type: 'coordinate_x', p_id: pid, x: 'dx', temporary, driving: true } as never);
  w.push_primitive({ id: '__y', type: 'coordinate_y', p_id: pid, y: 'dy', temporary, driving: true } as never);
  // initial solve at the drag point's current location
  w.set_sketch_param('dx', p.x); w.set_sketch_param('dy', p.y);
  w.solve(Algorithm.DogLeg); w.apply_solution();
  return w;
}
for (const temporary of [true, false]) {
  const w = build(temporary);
  const cur = w.sketch_index.get_primitive(pid) as any;
  const sx = cur.x, sy = cur.y;
  const times: number[] = [];
  let st = -1;
  for (let k = 1; k <= frames; k++) {
    w.set_sketch_param('dx', sx + ((target[0] - sx) * k) / frames);
    w.set_sketch_param('dy', sy + ((target[1] - sy) * k) / frames);
    const t0 = performance.now(); st = w.solve(Algorithm.DogLeg); w.apply_solution(); times.push(performance.now() - t0);
  }
  const fin = w.sketch_index.get_primitive(pid) as any;
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ mode: temporary ? 'temporary' : 'driving', status: st, medianFrameMs: +times[10].toFixed(2), err: +Math.hypot(fin.x - target[0], fin.y - target[1]).toExponential(2) }));
  w.destroy_gcs_module();
}
