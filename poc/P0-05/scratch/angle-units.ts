import { init_planegcs_module, GcsWrapper, Algorithm, DebugMode } from '@salusoft89/planegcs';
const mod = await init_planegcs_module();
for (const ang of [30, Math.PI / 6]) {
  const w = new GcsWrapper(new mod.GcsSystem(), mod);
  w.debug_mode = DebugMode.NoDebug;
  const prims: any[] = [
    { id: 'O', type: 'point', x: 0, y: 0, fixed: false }, { id: 'P', type: 'point', x: 10, y: 0.5, fixed: false },
    { id: 'Q', type: 'point', x: 8, y: 6, fixed: false }, { id: 'R', type: 'point', x: 1, y: 1, fixed: false },
    { id: 'l1', type: 'line', p1_id: 'O', p2_id: 'P' }, { id: 'l2', type: 'line', p1_id: 'R', p2_id: 'Q' },
    { id: 'fO', type: 'coordinate_x', p_id: 'O', x: 0 }, { id: 'fO2', type: 'coordinate_y', p_id: 'O', y: 0 },
    { id: 'fP', type: 'coordinate_y', p_id: 'P', y: 0 }, { id: 'fPx', type: 'coordinate_x', p_id: 'P', x: 10 },
    { id: 'fRx', type: 'coordinate_x', p_id: 'R', x: 1 }, { id: 'fRy', type: 'coordinate_y', p_id: 'R', y: 1 },
    { id: 'ang', type: 'l2l_angle_ll', l1_id: 'l1', l2_id: 'l2', angle: ang },
    { id: 'lenQ', type: 'p2p_distance', p1_id: 'R', p2_id: 'Q', distance: 5 },
  ];
  for (const p of prims) w.push_primitive(p);
  const st = w.solve(Algorithm.DogLeg); w.apply_solution();
  const Q = w.sketch_index.get_primitive('Q') as any, R = w.sketch_index.get_primitive('R') as any;
  const a = Math.atan2(Q.y - R.y, Q.x - R.x) * 180 / Math.PI;
  console.log('angle input', ang.toFixed(4), 'status', st, 'Q', Q.x.toFixed(4), Q.y.toFixed(4), 'R->Q direction deg', a.toFixed(3), 'dof', w.gcs.dof());
  w.destroy_gcs_module();
}
