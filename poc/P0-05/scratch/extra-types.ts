import { init_planegcs_module, GcsWrapper, Algorithm, DebugMode } from '@salusoft89/planegcs';
const mod = await init_planegcs_module();
function run(name: string, prims: Record<string, unknown>[], report: string[]) {
  const w = new GcsWrapper(new mod.GcsSystem(), mod);
  w.debug_mode = DebugMode.NoDebug;
  for (const p of prims) w.push_primitive(p as never);
  const st = w.solve(Algorithm.DogLeg);
  w.apply_solution();
  const get = (id: string) => w.sketch_index.get_primitive(id) as any;
  const out: Record<string, unknown> = { status: st, dof: w.gcs.dof(), conflicting: w.get_gcs_conflicting_constraints(), redundant: w.get_gcs_redundant_constraints() };
  for (const id of report) { const o = get(id); out[id] = o?.x !== undefined ? [+o.x.toFixed(6), +o.y.toFixed(6)] : o?.radius !== undefined ? +o.radius.toFixed(6) : o; }
  console.log(name, JSON.stringify(out));
  w.destroy_gcs_module();
}
// 1) Symmetric about a line: A free, B free, mirror line fixed on x-axis through origin, A fixed at (3,4) -> B should be (3,-4)
run('symmetric_ppl', [
  { id: 'A', type: 'point', x: 3, y: 4, fixed: false }, { id: 'B', type: 'point', x: 1, y: 1, fixed: false },
  { id: 'O', type: 'point', x: 0, y: 0, fixed: false }, { id: 'X', type: 'point', x: 5, y: 0.2, fixed: false },
  { id: 'L', type: 'line', p1_id: 'O', p2_id: 'X' },
  { id: 'fO', type: 'coordinate_x', p_id: 'O', x: 0 }, { id: 'fO2', type: 'coordinate_y', p_id: 'O', y: 0 },
  { id: 'fX', type: 'coordinate_y', p_id: 'X', y: 0 }, { id: 'fX2', type: 'coordinate_x', p_id: 'X', x: 5 },
  { id: 'fA', type: 'coordinate_x', p_id: 'A', x: 3 }, { id: 'fA2', type: 'coordinate_y', p_id: 'A', y: 4 },
  { id: 'sym', type: 'p2p_symmetric_ppl', p1_id: 'A', p2_id: 'B', l_id: 'L' },
], ['B']);
// 2) Angle between two lines: line1 horizontal fixed, line2 from origin with angle 30 deg, length free
run('l2l_angle_ll', [
  { id: 'O', type: 'point', x: 0, y: 0, fixed: false }, { id: 'P', type: 'point', x: 10, y: 0.5, fixed: false },
  { id: 'Q', type: 'point', x: 8, y: 6, fixed: false }, { id: 'R', type: 'point', x: 1, y: 1, fixed: false },
  { id: 'l1', type: 'line', p1_id: 'O', p2_id: 'P' }, { id: 'l2', type: 'line', p1_id: 'R', p2_id: 'Q' },
  { id: 'fO', type: 'coordinate_x', p_id: 'O', x: 0 }, { id: 'fO2', type: 'coordinate_y', p_id: 'O', y: 0 },
  { id: 'fP', type: 'coordinate_y', p_id: 'P', y: 0 }, { id: 'fRx', type: 'coordinate_x', p_id: 'R', x: 1 }, { id: 'fRy', type: 'coordinate_y', p_id: 'R', y: 1 },
  { id: 'ang', type: 'l2l_angle_ll', l1_id: 'l1', l2_id: 'l2', angle: 30 },
  { id: 'lenQ', type: 'p2p_distance', p1_id: 'R', p2_id: 'Q', distance: 5 },
], ['Q']);
// 3) Diameter of a circle with centre fixed
run('circle_diameter', [
  { id: 'C', type: 'point', x: 1, y: 1, fixed: false },
  { id: 'K', type: 'circle', c_id: 'C', radius: 3 },
  { id: 'fC', type: 'coordinate_x', p_id: 'C', x: 1 }, { id: 'fC2', type: 'coordinate_y', p_id: 'C', y: 1 },
  { id: 'dia', type: 'circle_diameter', c_id: 'K', diameter: 25 },
], ['K']);
// 4) Collinear via two point_on_line constraints: P1 and P2 on fixed line y = 2 (x-axis offset)
run('collinear_pl_x2', [
  { id: 'A', type: 'point', x: 0, y: 0, fixed: false }, { id: 'B', type: 'point', x: 10, y: 0, fixed: false },
  { id: 'P', type: 'point', x: 3, y: 1, fixed: false }, { id: 'Q', type: 'point', x: 7, y: 1.5, fixed: false },
  { id: 'L', type: 'line', p1_id: 'A', p2_id: 'B' },
  { id: 'fA', type: 'coordinate_x', p_id: 'A', x: 0 }, { id: 'fA2', type: 'coordinate_y', p_id: 'A', y: 0 },
  { id: 'fB', type: 'coordinate_y', p_id: 'B', y: 0 }, { id: 'fB2', type: 'coordinate_x', p_id: 'B', x: 10 },
  { id: 'c1', type: 'point_on_line_pl', p_id: 'P', l_id: 'L' }, { id: 'c2', type: 'point_on_line_pl', p_id: 'Q', l_id: 'L' },
  { id: 'fP', type: 'coordinate_x', p_id: 'P', x: 3 }, { id: 'fQ', type: 'coordinate_x', p_id: 'Q', x: 7 },
], ['P', 'Q']);
