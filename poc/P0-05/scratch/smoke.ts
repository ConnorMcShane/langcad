import { make_gcs_wrapper, Algorithm } from '@salusoft89/planegcs';
const t0 = performance.now();
const gcs = await make_gcs_wrapper();
const t1 = performance.now();
gcs.push_primitives_and_params([
  { id: '0', type: 'point', x: 1, y: 2, fixed: false },
  { id: '1', type: 'point', x: 3, y: 4, fixed: false },
  { id: '2', type: 'line', p1_id: '0', p2_id: '1' },
  { id: 'c1', type: 'horizontal_l', l_id: '2' },
  { id: 'c2', type: 'p2p_distance', p1_id: '0', p2_id: '1', distance: 10 },
] as any);
const st = gcs.solve(Algorithm.DogLeg);
gcs.apply_solution();
console.log('load ms', (t1 - t0).toFixed(1), 'status', st, 'dof', gcs.gcs.dof(), 'params', gcs.get_gcs_params());
console.log('conf', gcs.get_gcs_conflicting_constraints(), 'red', gcs.get_gcs_redundant_constraints());
console.log(gcs.sketch_index.get_primitives().map((p: any) => p.id + ':' + p.type + ' ' + JSON.stringify(p)).join('\n'));
