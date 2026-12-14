import { init_planegcs_module, GcsWrapper, Algorithm, DebugMode } from '@salusoft89/planegcs';
const mod = await init_planegcs_module();
const sk = (w: GcsWrapper) => {
  w.push_primitive({ id: '0', type: 'point', x: 1, y: 2, fixed: false } as never);
  w.push_primitive({ id: '1', type: 'point', x: 3, y: 4, fixed: false } as never);
  w.push_primitive({ id: '2', type: 'line', p1_id: '0', p2_id: '1' } as never);
  w.push_primitive({ id: 'h', type: 'horizontal_l', l_id: '2' } as never);
  w.push_primitive({ id: 'h2', type: 'horizontal_l', l_id: '2' } as never);
};
const w = new GcsWrapper(new mod.GcsSystem(), mod);
w.debug_mode = DebugMode.NoDebug;
sk(w);
const st = w.solve(Algorithm.DogLeg);
console.error('STATUS', st, 'debug_mode', w.debug_mode, 'redundant', w.get_gcs_redundant_constraints());
