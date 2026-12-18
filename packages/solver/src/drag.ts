// Dragging. A drag session holds the solved sketch and moves one handle (a point, a line, a circle's radius or an
// arc) with the pointer. Each pointer move becomes one or more solver calls:
//
//   - Pins are driving when the pinned coordinates are independent of the sketch's constraints at the start, checked
//     by rank on sparse rows (pinsIndependent in analysis.ts). Otherwise, or when a driving pin cannot be met, the
//     session switches to temporary pins for good: the solver then gets as close to the pointer as the constraints allow.
//   - Every candidate frame must (a) satisfy every constraint, (b) be non-degenerate (no line collapsed, no radius lost,
//     no arc flipped: sweeps are NOT normalised during a drag, so passing through zero or through 2 pi is a flip), and
//     (c) move each variable by at most a small multiple of the pointer step (continuity). A rejected candidate halves
//     the step and retries from the last accepted state.
//   - When the step gets too small, or the move runs out of its time budget, the frame is 'ok' at the nearest valid
//     position if it made progress, and 'stalled' (holding the last valid geometry) only if no valid step existed.
//   - Lines, radii, arc lengths and centre distances may not collapse below max(0.001 mm, 0.1 percent of their drag-start
//     size). A frame that would cross that limit is invalid, like a flip.
//   - No full analysis (rank, DOF, redundancy) runs during a move.

import { pinsIndependent, type Sparse } from './analysis';
import { maxResidual } from './equations';
import { firstDegeneracy, wrapTurn } from './geometry';
import { lower, type Model } from './model';
import { build, destroy, readVariables, runSolve, setPinValue, type Built, type PgModule, type PinSpec } from './planegcs';
import { geometryOf, solveSketch, VERIFY_TOL } from './solve';
import { SKETCH_ORIGIN_ID } from './types';
import type { Diagnostic, DragFrame, DragHandle, DragRefused, Id, PinMode, Point2, SketchInput } from './types';

/** Allowed motion of any variable per unit of pointer motion in one step. */
const CONTINUITY_FACTOR = 10;
const CONTINUITY_FLOOR = 1e-6;
const MIN_STEP = 1 / 256;
const MAX_CALLS_PER_MOVE = 96;
/** Wall-clock budget of one pointer move. A move that runs longer stops at its last valid position. */
export const MOVE_BUDGET_MS = 150;

export interface DragSession {
  readonly pinMode: PinMode;
  move(pointer: Point2): DragFrame;
  end(): DragFrame;
}

export type DragBegin =
  | { readonly ok: true; readonly session: DragSession; readonly pinMode: PinMode; readonly diagnostics: readonly Diagnostic[] }
  | DragRefused;

interface HandlePins {
  /** Pin specs for the planegcs builder. Names are unique per handle. */
  readonly specs: PinSpec[];
  /** Start coordinates of each pin, in the same order as the specs. */
  readonly start: { readonly point?: Point2; readonly radius?: number }[];
  /** Pointer position at begin. Point, line and arc drags move by (pointer - grab). */
  readonly grab: Point2;
  /** Radius drags use the centre position at begin. */
  readonly centre?: Point2;
}

function refuse(message: string, entityIds: Id[] = []): DragRefused {
  return {
    ok: false,
    diagnostics: [{ severity: 'error', code: 'invalid-reference', message, constraintIds: [], entityIds }],
  };
}

function handlePins(model: Model, handle: DragHandle, v: Float64Array, grab: Point2): HandlePins | string {
  const pointIdx = (id: Id): number | undefined => model.pointIndex.get(id);
  const at = (i: number): Point2 => ({ x: v[model.points[i]!.xi]!, y: v[model.points[i]!.xi + 1]! });
  const specs: PinSpec[] = [];
  const start: { point?: Point2; radius?: number }[] = [];
  const addPoint = (i: number, name: string) => {
    specs.push({ kind: 'point', name, point: i, x: at(i).x, y: at(i).y });
    start.push({ point: at(i) });
  };
  switch (handle.kind) {
    case 'point': {
      const i = pointIdx(handle.point);
      if (i === undefined) return `'${handle.point}' is not a point in the sketch.`;
      addPoint(i, 'pin0');
      return { specs, start, grab };
    }
    case 'line': {
      const ln = model.lines[model.lineIndex.get(handle.line) ?? -1];
      if (!ln) return `'${handle.line}' is not a line in the sketch.`;
      addPoint(ln.a, 'pin0');
      addPoint(ln.b, 'pin1');
      return { specs, start, grab };
    }
    case 'arc': {
      const ci = model.curveIndex.get(handle.arc);
      const c = ci === undefined ? undefined : model.curves[ci];
      if (!c || c.kind !== 'arc') return `'${handle.arc}' is not an arc in the sketch.`;
      addPoint(c.c, 'pin0');
      addPoint(c.s, 'pin1');
      addPoint(c.e, 'pin2');
      return { specs, start, grab };
    }
    case 'circleRadius': {
      const ci = model.curveIndex.get(handle.circle);
      const c = ci === undefined ? undefined : model.curves[ci];
      if (!c || c.kind !== 'circle') return `'${handle.circle}' is not a circle in the sketch.`;
      specs.push({ kind: 'radius', name: 'pin0', curve: ci!, value: v[c.r]! });
      start.push({ radius: v[c.r]! });
      return { specs, start, grab, centre: at(c.c) };
    }
  }
}

/** Target coordinates for a pointer position, for every pin in order. */
function targetsFor(hp: HandlePins, handle: DragHandle, pointer: Point2): { x: number; y: number; r?: number }[] {
  if (handle.kind === 'circleRadius') {
    const c = hp.centre!;
    return [{ x: 0, y: 0, r: Math.max(Math.hypot(pointer.x - c.x, pointer.y - c.y), 1e-6) }];
  }
  const dx = pointer.x - hp.grab.x, dy = pointer.y - hp.grab.y;
  return hp.start.map((s) => ({ x: s.point!.x + dx, y: s.point!.y + dy }));
}

/** Sparse rows of the pins: a point pins its x and y coordinates, a radius pins its own variable. */
function pinRows(model: Model, specs: readonly PinSpec[]): Sparse[] {
  const rows: Sparse[] = [];
  for (const s of specs) {
    if (s.kind === 'point') {
      const p = model.points[s.point]!;
      rows.push(new Map([[p.xi, 1]]), new Map([[p.xi + 1, 1]]));
    } else {
      rows.push(new Map([[model.curves[s.curve]!.r, 1]]));
    }
  }
  return rows;
}

interface Guard {
  /** Smallest allowed value of the measure during the drag. */
  readonly min: number;
  readonly measure: (v: Float64Array) => number;
  readonly what: string;
}

/** Smallest allowed value during a drag: 0.1 percent of the drag-start size, never below 0.001 mm, and never above the start. */
function limitFor(size0: number): number {
  return Math.min(size0, Math.max(0.001, 0.001 * size0));
}

/**
 * Lengths that a drag must not collapse: every line, every radius, every arc length, and the distance between every
 * pair of curve centres that starts apart (concentric curves stay concentric).
 */
export function dragGuards(model: Model, v0: Float64Array): Guard[] {
  const out: Guard[] = [];
  const dist = (ia: number, ib: number) => (v: Float64Array) => Math.hypot(v[ib]! - v[ia]!, v[ib + 1]! - v[ia + 1]!);
  for (const l of model.lines) {
    const m = dist(model.points[l.a]!.xi, model.points[l.b]!.xi);
    out.push({ min: limitFor(m(v0)), measure: m, what: `line ${l.id}` });
  }
  for (const c of model.curves) {
    out.push({ min: limitFor(v0[c.r]!), measure: (v) => v[c.r]!, what: `radius of ${c.id}` });
    if (c.kind === 'arc') {
      const len = (v: Float64Array) => v[c.r]! * (v[c.aei]! - v[c.asi]!);
      out.push({ min: limitFor(len(v0)), measure: len, what: `arc ${c.id}` });
    }
  }
  for (let i = 0; i < model.curves.length; i++) {
    for (let j = i + 1; j < model.curves.length; j++) {
      const a = model.points[model.curves[i]!.c]!, b = model.points[model.curves[j]!.c]!;
      const m = dist(a.xi, b.xi);
      const d0 = m(v0);
      if (d0 > 0) out.push({ min: limitFor(d0), measure: m, what: `centres of ${model.curves[i]!.id} and ${model.curves[j]!.id}` });
    }
  }
  return out;
}

/** Variable vector of a solved geometry (sweeps normalised to [0, 2 pi)), in the model's layout. */
function variablesFrom(model: Model, points: Readonly<Record<Id, Point2>>, radii: Readonly<Record<Id, number>>): Float64Array {
  // An ellipse's radii and rotation are not solved (P8-07): they keep their values from the model.
  const v = Float64Array.from(model.x0);
  for (const p of model.points) {
    // The origin is not an entity: its fixed position is (0, 0).
    const q = p.id === SKETCH_ORIGIN_ID ? { x: 0, y: 0 } : points[p.id]!;
    v[p.xi] = q.x;
    v[p.xi + 1] = q.y;
  }
  for (const c of model.curves) {
    v[c.r] = radii[c.id]!;
    if (c.kind === 'arc') {
      const C = points[model.points[c.c]!.id]!;
      const S = points[model.points[c.s]!.id]!;
      const E = points[model.points[c.e]!.id]!;
      const a0 = Math.atan2(S.y - C.y, S.x - C.x);
      const a1 = Math.atan2(E.y - C.y, E.x - C.x);
      v[c.asi] = a0;
      v[c.aei] = a0 + wrapTurn(a1 - a0);
    }
  }
  return v;
}

export function beginDrag(mod: PgModule, sketch: SketchInput, handle: DragHandle, grab: Point2): DragBegin {
  // Start from the same solution the sketch shows: the full solve, including the pinned retry for collapsed curves.
  // A sketch that is inconsistent or has no valid shape is refused, with the solve's own diagnostics.
  const solved = solveSketch(mod, sketch);
  if (!solved.solved) {
    const errors = solved.diagnostics.filter((d) => d.severity === 'error');
    return { ok: false, diagnostics: errors.length > 0 ? errors : [{ severity: 'error', code: 'not-solved', message: 'The sketch could not be solved, so it cannot be dragged.', constraintIds: [], entityIds: [] }] };
  }
  const model = lower(sketch);
  const v = variablesFrom(model, solved.points, solved.radii);

  const hp = handlePins(model, handle, v, grab);
  if (typeof hp === 'string') return refuse(hp);
  const independent = pinsIndependent(model, v, pinRows(model, hp.specs));
  const session = new Session(mod, model, handle, hp, v, independent ? 'driving' : 'temporary');
  return {
    ok: true,
    session,
    pinMode: session.pinMode,
    diagnostics: session.startDiagnostics(),
  };
}

class Session implements DragSession {
  private mode: PinMode;
  private built: Built | null = null;
  private accepted: Float64Array;
  private pointer: Point2;
  private readonly diagnostics: Diagnostic[] = [];
  private ended = false;
  private readonly startInfo: Diagnostic[] = [];
  private readonly guards: Guard[];

  constructor(
    private readonly mod: PgModule,
    private readonly model: Model,
    private readonly handle: DragHandle,
    private readonly hp: HandlePins,
    v0: Float64Array,
    mode: PinMode,
  ) {
    this.mode = mode;
    this.guards = dragGuards(model, v0);
    this.accepted = Float64Array.from(v0);
    this.pointer = hp.grab;
    if (mode === 'temporary') {
      this.startInfo.push({
        severity: 'info',
        code: 'drag-pins-temporary',
        message: 'This drag uses soft pins, because the dragged entity is fixed by the other constraints. The sketch will follow the pointer as closely as its constraints allow.',
        constraintIds: [],
        entityIds: [],
      });
    }
  }

  get pinMode(): PinMode {
    return this.mode;
  }

  startDiagnostics(): Diagnostic[] {
    return [...this.startInfo];
  }

  private ensureBuilt(): Built {
    if (!this.built) this.built = build(this.mod, this.model, this.hp.specs, this.mode === 'temporary');
    return this.built;
  }

  private switchToTemporary(): void {
    if (this.mode === 'temporary') return;
    this.mode = 'temporary';
    if (this.built) destroy(this.built);
    this.built = null;
    this.diagnostics.push({
      severity: 'info',
      code: 'drag-pins-temporary',
      message: 'A driving pin could not be met, so this drag switched to soft pins.',
      constraintIds: [],
      entityIds: [],
    });
  }

  /** Puts the solver state back to the given geometry, so each candidate starts from it. */
  private restore(b: Built, v: Float64Array): void {
    const w = b.w;
    const set = (i: number, val: number) => w.gcs.set_p_param(i, val, false);
    for (const p of this.model.points) {
      const base = w.p_param_index.get(p.pg)!;
      set(base, v[p.xi]!);
      set(base + 1, v[p.xi + 1]!);
    }
    for (const c of this.model.curves) {
      const base = w.p_param_index.get(c.pg)!;
      if (c.kind === 'circle') set(base, v[c.r]!);
      else {
        set(base, v[c.asi]!);
        set(base + 1, v[c.aei]!);
        set(base + 2, v[c.r]!);
      }
    }
  }

  /** Tries one candidate pointer position from the accepted state. A candidate is accepted only if it is a valid frame. */
  private attempt(pc: Point2, from: Point2): { ok: boolean; v: Float64Array; disp: number } {
    const b = this.ensureBuilt();
    this.restore(b, this.accepted);
    const targets = targetsFor(this.hp, this.handle, pc);
    this.hp.specs.forEach((spec, k) => {
      const t = targets[k]!;
      if (spec.kind === 'point') {
        setPinValue(b, `${spec.name}:x`, t.x);
        setPinValue(b, `${spec.name}:y`, t.y);
      } else {
        setPinValue(b, spec.name, t.r!);
      }
    });
    runSolve(b, 'dogleg');
    const v = readVariables(b, this.model);
    const resid = maxResidual(this.model, v);
    let disp = 0;
    for (let i = 0; i < v.length; i++) disp = Math.max(disp, Math.abs(v[i]! - this.accepted[i]!));
    const moved = Math.hypot(pc.x - from.x, pc.y - from.y);
    const allowance = CONTINUITY_FACTOR * moved + CONTINUITY_FLOOR;
    let pinsOk = true;
    if (this.mode === 'driving') {
      this.hp.specs.forEach((spec, k) => {
        const t = targets[k]!;
        if (spec.kind === 'point') {
          const p = this.model.points[spec.point]!;
          if (Math.abs(v[p.xi]! - t.x) > VERIFY_TOL || Math.abs(v[p.xi + 1]! - t.y) > VERIFY_TOL) pinsOk = false;
        } else if (Math.abs(v[this.model.curves[spec.curve]!.r]! - t.r!) > VERIFY_TOL) {
          pinsOk = false;
        }
      });
    }
    // Raw sweeps (no normalisation): a flip through zero or through 2 pi, and any collapsed line, circle or arc, is invalid.
    const valid = firstDegeneracy(this.model, v) === null;
    const guardsOk = this.guards.every((g) => g.measure(v) >= g.min - 1e-12);
    const ok = resid <= VERIFY_TOL && pinsOk && disp <= allowance && valid && guardsOk;
    return { ok, v, disp };
  }

  move(pointer: Point2): DragFrame {
    if (this.ended) throw new Error('drag session has ended');
    const t0 = performance.now();
    const target = pointer;
    let pAcc = this.pointer;
    let h = 1;
    let steps = 0;
    let maxDisp = 0;
    let guard = 0;
    while (Math.hypot(target.x - pAcc.x, target.y - pAcc.y) > 1e-12) {
      if (++guard > MAX_CALLS_PER_MOVE || performance.now() - t0 > MOVE_BUDGET_MS) {
        break;
      }
      const pc: Point2 = { x: pAcc.x + h * (target.x - pAcc.x), y: pAcc.y + h * (target.y - pAcc.y) };
      steps++;
      let res = this.attempt(pc, pAcc);
      if (!res.ok && this.mode === 'driving') {
        // The driving pins cannot be met with the constraints here. Continue with soft pins.
        this.switchToTemporary();
        res = this.attempt(pc, pAcc);
      }
      if (res.ok) {
        this.accepted = Float64Array.from(res.v);
        pAcc = pc;
        maxDisp = Math.max(maxDisp, res.disp);
        h = Math.min(1, h * 2);
      } else {
        h /= 2;
        if (h < MIN_STEP) {
          break;
        }
      }
    }
    // 'ok' whenever the frame made progress, even if it stopped short of the pointer: the geometry is then the nearest
    // valid position. 'stalled' only when no valid step existed at all, and the last valid geometry is held.
    const reached = Math.hypot(target.x - pAcc.x, target.y - pAcc.y) <= 1e-12;
    const progressed = pAcc.x !== this.pointer.x || pAcc.y !== this.pointer.y;
    const stalledFrame = !reached && !progressed;
    this.pointer = pAcc;
    const diag: Diagnostic[] = [...this.diagnostics];
    this.diagnostics.length = 0;
    if (stalledFrame) {
      diag.push({
        severity: 'warning',
        code: 'drag-stalled',
        message: 'No valid geometry is one step from here: the pointer position would collapse a line, radius or arc, or flip an arc. The geometry is held at the last valid position.',
        constraintIds: [],
        entityIds: [],
      });
    }
    // Restore the solver to the accepted state, so the next move starts from it.
    if (this.built) this.restore(this.built, this.accepted);
    const g = geometryOf(this.model, this.accepted);
    return {
      status: stalledFrame ? 'stalled' : 'ok',
      solved: true,
      pinMode: this.mode,
      points: g.points,
      radii: g.radii,
      steps,
      maxDisplacement: maxDisp,
      diagnostics: diag,
      ms: performance.now() - t0,
    };
  }

  end(): DragFrame {
    if (!this.ended) {
      this.ended = true;
      if (this.built) destroy(this.built);
      this.built = null;
    }
    const g = geometryOf(this.model, this.accepted);
    return {
      status: 'ok',
      solved: true,
      pinMode: this.mode,
      points: g.points,
      radii: g.radii,
      steps: 0,
      maxDisplacement: 0,
      diagnostics: [],
      ms: 0,
    };
  }
}
