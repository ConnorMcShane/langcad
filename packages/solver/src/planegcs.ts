// The only module that imports @salusoft89/planegcs (FreeCAD PlaneGCS, LGPL-2.1-or-later, WASM).
// Nothing exported from here carries planegcs types. Callers see Model, Eq and plain numbers.
//
// The WASM file is loaded from its own URL (`wasmUrl`, a Vite `?url` import in the worker). Without a URL,
// the planegcs glue loads it next to its own module, which is what Node tests use.

import { Algorithm, DebugMode, GcsWrapper, init_planegcs_module } from '@salusoft89/planegcs';
import type { Eq, EqEntry, Ln, Model } from './model';

export type PgModule = Awaited<ReturnType<typeof init_planegcs_module>>;

export async function loadPlanegcs(wasmUrl?: string): Promise<PgModule> {
  const init = init_planegcs_module as unknown as (opts?: { locateFile?: () => string }) => Promise<PgModule>;
  return wasmUrl ? init({ locateFile: () => wasmUrl }) : init();
}

/** A driving or temporary pin: a point coordinate pair or a radius, set to a value through a sketch parameter. */
export type PinSpec =
  | { readonly kind: 'point'; readonly name: string; readonly point: number; readonly x: number; readonly y: number }
  | { readonly kind: 'radius'; readonly name: string; readonly curve: number; readonly value: number };

export interface Built {
  readonly w: GcsWrapper;
  readonly mod: PgModule;
  /** planegcs constraint tag to our constraint id (or '#arc:…'). Pins are not included. */
  readonly tagToCid: ReadonlyMap<string, string>;
  readonly pinNames: readonly string[];
}

export function build(mod: PgModule, model: Model, pins: readonly PinSpec[] = [], temporaryPins = false): Built {
  const w = new GcsWrapper(new mod.GcsSystem(), mod);
  w.debug_mode = DebugMode.NoDebug;
  const P = (i: number) => model.points[i]!.pg;
  for (const p of model.points) {
    w.push_primitive({ id: p.pg, type: 'point', x: p.x0, y: p.y0, fixed: false } as never);
  }
  for (const l of model.lines) {
    w.push_primitive({ id: l.pg, type: 'line', p1_id: P(l.a), p2_id: P(l.b) } as never);
  }
  for (const c of model.curves) {
    if (c.kind === 'circle') {
      w.push_primitive({ id: c.pg, type: 'circle', c_id: P(c.c), radius: model.x0[c.r] } as never);
    } else {
      w.push_primitive({
        id: c.pg,
        type: 'arc',
        c_id: P(c.c),
        radius: model.x0[c.r],
        start_angle: model.x0[c.asi],
        end_angle: model.x0[c.aei],
        start_id: P(c.s),
        end_id: P(c.e),
      } as never);
    }
  }
  for (const h of model.helperLines) {
    w.push_primitive({ id: h.pg, type: 'line', p1_id: P(h.a), p2_id: P(h.b) } as never);
  }

  const tagToCid = new Map<string, string>();
  const add = (cid: string, tag: string, prim: Record<string, unknown>) => {
    tagToCid.set(tag, cid);
    w.push_primitive({ id: tag, ...prim } as never);
  };
  for (const entry of model.eqs) {
    lowerEq(model, entry, (tag, prim) => add(entry.cid, tag, prim));
  }

  // Pins: values live in sketch parameters, so each frame only calls set_sketch_param.
  const pinNames: string[] = [];
  for (const pin of pins) {
    if (pin.kind === 'point') {
      const nx = `${pin.name}:x`, ny = `${pin.name}:y`;
      w.push_sketch_param(nx, pin.x);
      w.push_sketch_param(ny, pin.y);
      const extra = temporaryPins ? { temporary: true } : {};
      w.push_primitive({ id: `${pin.name}:x`, type: 'coordinate_x', p_id: P(pin.point), x: nx, ...extra } as never);
      w.push_primitive({ id: `${pin.name}:y`, type: 'coordinate_y', p_id: P(pin.point), y: ny, ...extra } as never);
      pinNames.push(nx, ny);
    } else {
      const c = model.curves[pin.curve]!;
      w.push_sketch_param(pin.name, pin.value);
      const extra = temporaryPins ? { temporary: true } : {};
      if (c.kind === 'circle') {
        w.push_primitive({ id: pin.name, type: 'circle_radius', c_id: c.pg, radius: pin.name, ...extra } as never);
      } else {
        w.push_primitive({ id: pin.name, type: 'arc_radius', a_id: c.pg, radius: pin.name, ...extra } as never);
      }
      pinNames.push(pin.name);
    }
  }
  return { w, mod, tagToCid, pinNames };
}

function lowerEq(model: Model, entry: EqEntry, add: (tag: string, prim: Record<string, unknown>) => void): void {
  const tag = entry.tag;
  const P = (i: number) => model.points[i]!.pg;
  const L = (l: Ln) => l.pg;
  const eq: Eq = entry.eq;
  switch (eq.t) {
    case 'coinc': add(tag, { type: 'p2p_coincident', p1_id: P(eq.p), p2_id: P(eq.q) }); return;
    case 'hpp': add(tag, { type: 'horizontal_pp', p1_id: P(eq.p), p2_id: P(eq.q) }); return;
    case 'vpp': add(tag, { type: 'vertical_pp', p1_id: P(eq.p), p2_id: P(eq.q) }); return;
    case 'par': add(tag, { type: 'parallel', l1_id: L(eq.a), l2_id: L(eq.b) }); return;
    case 'perp': add(tag, { type: 'perpendicular_ll', l1_id: L(eq.a), l2_id: L(eq.b) }); return;
    case 'eqlen': add(tag, { type: 'equal_length', l1_id: L(eq.a), l2_id: L(eq.b) }); return;
    case 'eqrad': {
      const a = model.curves[eq.a]!, b = model.curves[eq.b]!;
      if (a.kind === 'circle' && b.kind === 'circle') add(tag, { type: 'equal_radius_cc', c1_id: a.pg, c2_id: b.pg });
      else if (a.kind === 'arc' && b.kind === 'arc') add(tag, { type: 'equal_radius_aa', a1_id: a.pg, a2_id: b.pg });
      else if (a.kind === 'circle') add(tag, { type: 'equal_radius_ca', c1_id: a.pg, a2_id: b.pg });
      else add(tag, { type: 'equal_radius_ca', c1_id: b.pg, a2_id: a.pg });
      return;
    }
    case 'onLine': add(tag, { type: 'point_on_line_pl', p_id: P(eq.p), l_id: L(eq.l) }); return;
    case 'onCurve': {
      const c = model.curves[eq.cv]!;
      if (c.kind === 'circle') add(tag, { type: 'point_on_circle', p_id: P(eq.p), c_id: c.pg });
      else add(tag, { type: 'point_on_arc', p_id: P(eq.p), a_id: c.pg });
      return;
    }
    case 'tanLine': {
      const c = model.curves[eq.cv]!;
      if (c.kind === 'circle') add(tag, { type: 'tangent_lc', l_id: L(eq.l), c_id: c.pg });
      else add(tag, { type: 'tangent_la', l_id: L(eq.l), a_id: c.pg });
      return;
    }
    case 'tanCurves': {
      const a = model.curves[eq.a]!, b = model.curves[eq.b]!;
      add(tag, {
        type: 'tangent_circumf',
        p1_id: P(a.c),
        p2_id: P(b.c),
        rd1: { o_id: a.pg, prop: 'radius' },
        rd2: { o_id: b.pg, prop: 'radius' },
        internal: eq.internal,
      });
      return;
    }
    case 'perpBis': add(tag, { type: 'point_on_perp_bisector_ppp', p_id: P(eq.p), lp1_id: P(eq.a), lp2_id: P(eq.b) }); return;
    case 'symLine': add(tag, { type: 'p2p_symmetric_ppl', p1_id: P(eq.p1), p2_id: P(eq.p2), l_id: L(eq.l) }); return;
    case 'symPt': add(tag, { type: 'p2p_symmetric_ppp', p1_id: P(eq.p1), p2_id: P(eq.p2), p_id: P(eq.c) }); return;
    case 'angle': add(tag, { type: 'l2l_angle_ll', l1_id: L(eq.a), l2_id: L(eq.b), angle: eq.theta }); return;
    case 'radius': {
      const c = model.curves[eq.cv]!;
      add(tag, c.kind === 'circle'
        ? { type: 'circle_radius', c_id: c.pg, radius: eq.value }
        : { type: 'arc_radius', a_id: c.pg, radius: eq.value });
      return;
    }
    case 'diameter': {
      const c = model.curves[eq.cv]!;
      add(tag, c.kind === 'circle'
        ? { type: 'circle_diameter', c_id: c.pg, diameter: eq.value }
        : { type: 'arc_diameter', a_id: c.pg, diameter: eq.value });
      return;
    }
    case 'dist': add(tag, { type: 'p2p_distance', p1_id: P(eq.p), p2_id: P(eq.q), distance: eq.d }); return;
    case 'distLine': add(tag, { type: 'p2l_distance', p_id: P(eq.p), l_id: L(eq.l), distance: eq.d }); return;
    case 'hdiff':
    case 'vdiff': {
      const prop = eq.t === 'hdiff' ? 'x' : 'y';
      // planegcs: param2 - param1 = difference, so param1 = p and param2 = q gives q - p = d.
      add(tag, {
        type: 'difference',
        param1: { o_id: P(eq.p), prop },
        param2: { o_id: P(eq.q), prop },
        difference: eq.d,
      });
      return;
    }
    case 'fix':
      add(`${tag}x`, { type: 'coordinate_x', p_id: P(eq.p), x: eq.x });
      add(`${tag}y`, { type: 'coordinate_y', p_id: P(eq.p), y: eq.y });
      return;
    case 'arcRules':
      add(tag, { type: 'arc_rules', a_id: model.curves[eq.cv]!.pg });
      return;
  }
}

export interface SolveOutput {
  readonly status: number;
  readonly conflicting: readonly string[];
}

export type SolverAlgorithm = 'dogleg' | 'levenberg-marquardt';

/** Runs one solve. Pins with new values are set beforehand with setPinValue. */
export function runSolve(b: Built, algorithm: SolverAlgorithm = 'dogleg'): SolveOutput {
  const alg = algorithm === 'dogleg' ? Algorithm.DogLeg : Algorithm.LevenbergMarquardt;
  const status = b.w.solve(alg);
  // planegcs keeps the result in an internal buffer until it is applied to the parameters.
  b.w.gcs.apply_solution();
  const conflicting = b.w.get_gcs_conflicting_constraints().map((t) => String(t));
  return { status, conflicting };
}

/** Reads the solved parameters into a variable vector of the model's layout. */
export function readVariables(b: Built, model: Model): Float64Array {
  // Variables no planegcs primitive carries (an ellipse's radii and rotation, P8-07) keep their values from the model.
  const out = Float64Array.from(model.x0);
  const g = (i: number) => b.w.gcs.get_p_param(i);
  for (const p of model.points) {
    const base = b.w.p_param_index.get(p.pg);
    if (base === undefined) throw new Error(`point ${p.pg} has no planegcs parameters`);
    out[p.xi] = g(base);
    out[p.xi + 1] = g(base + 1);
  }
  for (const c of model.curves) {
    const base = b.w.p_param_index.get(c.pg);
    if (base === undefined) throw new Error(`curve ${c.pg} has no planegcs parameters`);
    if (c.kind === 'circle') {
      out[c.r] = g(base);
    } else {
      out[c.asi] = g(base);
      out[c.aei] = g(base + 1);
      out[c.r] = g(base + 2);
    }
  }
  return out;
}

export function setPinValue(b: Built, name: string, value: number): void {
  b.w.set_sketch_param(name, value);
}

export function destroy(b: Built): void {
  b.w.destroy_gcs_module();
}
