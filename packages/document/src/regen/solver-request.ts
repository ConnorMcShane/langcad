// A sketch as the solver takes it: its curves as numbers, its constraints with their sizes worked out, and offsets as constraints.

import {
  ANGLE,
  buildGraph,
  type Dimension,
  type Env,
  ExpressionError,
  type ExtraSketchEntity,
  findCycles,
  type FlatEntity,
  type Id,
  LENGTH,
  type ModelDocument,
  readsNames,
  type ScalarInput,
  type SketchConstraint,
  type SketchConstraintKind,
  type SketchFeature,
} from '@cad/language';
import type { SolverConstraint, SolverConstraintKind, SolveRequest } from '../contracts/solver';
import { canonicalJson } from '../core/canonical';
import { evaluateParameters, type ParameterValues } from './parameter-values';
import { type CopiedEdge, pinCopiedEdges } from './copied-edges';
import { FeatureFailure, scalar, whole } from './step-context';

/** Maps a schema constraint to the solver shape, evaluating its dimension in canonical units. */
/** The centre and radius of a circle or arc from its stored geometry, or undefined for anything else. */
function radialOf(entities: readonly FlatEntity[], id: string): { cx: number; cy: number; r: number } | undefined {
  const e = entities.find((x) => x.id === id);
  if (!e || (e.kind !== 'circle' && e.kind !== 'arc')) return undefined;
  const c = entities.find((x) => x.id === e.center);
  if (!c || c.kind !== 'point') return undefined;
  if (e.kind === 'circle') return { cx: c.x, cy: c.y, r: e.radius };
  const s = entities.find((x) => x.id === e.start);
  if (!s || s.kind !== 'point') return undefined;
  return { cx: c.x, cy: c.y, r: Math.hypot(s.x - c.x, s.y - c.y) };
}

/**
 * Whether two radial curves touch from inside, from their stored geometry: the centres are closer than the larger
 * radius. An internal tangent has centre distance |r1 - r2|, and an external one r1 + r2, so the larger radius is the
 * test. Undefined when either curve is not a circle or arc with a centre that is in the sketch.
 */
export function tangentIsInternal(entities: readonly FlatEntity[], a: string, b: string): boolean | undefined {
  const A = radialOf(entities, a);
  const B = radialOf(entities, b);
  if (!A || !B) return undefined;
  return Math.hypot(A.cx - B.cx, A.cy - B.cy) < Math.max(A.r, B.r);
}

/** A tangent constraint with its internal flag derived from the stored geometry; other constraints unchanged. */
function withDerivedInternal(k: SolverConstraintKind, entities: readonly FlatEntity[]): SolverConstraintKind {
  if (k.kind !== 'tangent') return k;
  const internal = tangentIsInternal(entities, k.a, k.b);
  return internal === undefined ? k : { ...k, internal };
}

/**
 * A size must be greater than zero. A parameter that makes it zero or negative (for example "width" set to -10 mm)
 * makes the sketch impossible, so the sketch feature fails with this reason instead of solving a different shape.
 */
function sizeOf(input: ScalarInput, expected: Dimension, env: Env, what: string): number {
  const v = scalar(input, expected, env);
  if (!(v > 0)) {
    const shown = expected.angle ? `${Number(((v * 180) / Math.PI).toFixed(3))} deg` : `${Number(v.toFixed(3))} mm`;
    // In the user's words: the kind of size, the name it reads (when it reads one), its value, and the rule.
    const named = readsNames(input.expr) ? ` "${input.expr}"` : '';
    throw new ExpressionError('NON_POSITIVE', `the ${what}${named} is ${shown}. A size must be greater than zero.`, whole(input.expr));
  }
  return v;
}

export function toSolverKind(k: SketchConstraintKind, env: Env): SolverConstraintKind {
  switch (k.kind) {
    case 'distance':
      return { kind: k.kind, a: k.a, b: k.b, value: sizeOf(k.value, LENGTH, env, 'distance') };
    case 'horizontalDistance':
    case 'verticalDistance': {
      // Horizontal and vertical dimensions are positive (ADR-008). A negative one is the same dimension with its two
      // points in the other order, so the solver receives the positive one with the points swapped. Zero is no dimension.
      const value = scalar(k.value, LENGTH, env);
      if (value === 0) throw new ExpressionError('NON_POSITIVE', 'the distance is 0 mm, and a size must be greater than zero', whole(k.value.expr));
      return value < 0 ? { kind: k.kind, a: k.b, b: k.a, value: -value } : { kind: k.kind, a: k.a, b: k.b, value };
    }
    case 'radius':
    case 'diameter':
      return { kind: k.kind, entity: k.entity, value: sizeOf(k.value, LENGTH, env, k.kind) };
    case 'distanceToLine':
      return { kind: k.kind, a: k.a, line: k.line, value: sizeOf(k.value, LENGTH, env, 'distance from the line') };
    case 'distanceBetweenLines':
      return { kind: k.kind, a: k.a, b: k.b, value: sizeOf(k.value, LENGTH, env, 'distance between the lines') };
    case 'offset':
      // Expanded into several solver relations by offsetParts, which evalSketch calls instead (ADR-013).
      throw new Error('an offset is expanded by offsetParts, not converted one-to-one');
    case 'angle':
      return { kind: 'angle', a: k.a, b: k.b, value: sizeOf(k.value, ANGLE, env, 'angle') };
    default:
      return k;
  }
}

/**
 * Constraint ids whose definition differs from the previous request, or that are new. Only ranks the suspects of a failed
 * solve; it never changes a solved result.
 */
export function changedConstraintIds(previous: SolveRequest, current: SolveRequest): Id[] {
  const before = new Map(previous.constraints.map((c) => [c.id, canonicalJson(c.constraint)] as const));
  return current.constraints.filter((c) => before.get(c.id) !== canonicalJson(c.constraint)).map((c) => c.id);
}

/** The points an entity refers to, as the solver sees them. */
function pointRefsOf(e: FlatEntity): string[] {
  switch (e.kind) {
    case 'line':
      return [e.start, e.end];
    case 'arc':
      return [e.center, e.start, e.end];
    case 'circle':
      return [e.center];
    case 'spline':
      return [...e.controlPoints];
    default:
      return [];
  }
}

/**
 * ADR-013: the solver's relations for one offset, derived from its id (`id#n`), and the helper entities they need. A pair of
 * lines is distanceBetweenLines (which makes them parallel), and a copy end that is not joined to anything else is also tied
 * at the same distance from the original's end, so the copy's end is square to the original.
 *
 * A pair of circles or arcs is concentric, and its radius follows from the original's by an exact relation inside the solve,
 * not from a stored number: a helper line from the shared centre, held horizontal; a helper point A on the original on that
 * line, and a helper point B on the copy on that line, with the distance between A and B equal to the offset. Along one ray
 * the radii differ by exactly that distance, so the copy's radius is the original's radius less side times the distance, and
 * it follows when the original changes. The helpers add as many relations as unknowns (no degree of freedom), and their ids
 * start with the offset's id, so the sketch never reports them. A free arc end is tied at the distance to the original's
 * end. A pair whose ends are not in the sketch is skipped.
 */
export function offsetParts(
  id: Id,
  k: Extract<SketchConstraintKind, { kind: 'offset' }>,
  entities: readonly FlatEntity[],
  constraints: readonly SketchConstraint[],
  env: Env,
): { entities: FlatEntity[]; constraints: SolverConstraint[] } {
  const value = sizeOf(k.value, LENGTH, env, 'offset distance');
  const byId = new Map(entities.map((e) => [e.id, e] as const));
  const refs = new Map<string, number>();
  for (const e of entities) for (const r of pointRefsOf(e)) refs.set(r, (refs.get(r) ?? 0) + 1);
  // A point joined by a coincident relation is not free, even when the copy is the only thing that refers to it.
  const joined = new Set<string>();
  for (const c of constraints) {
    if (c.enabled && c.constraint.kind === 'coincident') {
      joined.add(c.constraint.a.entity);
      joined.add(c.constraint.b.entity);
    }
  }
  const at = (pid: string): { x: number; y: number } | undefined => {
    const e = byId.get(pid);
    return e && e.kind === 'point' ? { x: e.x, y: e.y } : undefined;
  };
  const out: SolverConstraint[] = [];
  const helpers: FlatEntity[] = [];
  const push = (constraint: SolverConstraintKind): void => {
    out.push({ id: `${id}#${out.length}`, constraint });
  };
  // Each pair in the sketch's own order, so the derived ids are stable.
  for (const [pairIndex, p] of k.pairs.entries()) {
    const o = byId.get(p.original);
    const c = byId.get(p.copy);
    if (!o || !c) continue;
    if (o.kind === 'line' && c.kind === 'line') {
      push({ kind: 'distanceBetweenLines', a: o.id, b: c.id, value });
      const ends: [string, string][] = [
        [o.start, c.start],
        [o.end, c.end],
      ];
      for (const [oe, ce] of ends) {
        const free = (refs.get(ce) ?? 0) <= 1 && !joined.has(ce);
        if (free) push({ kind: 'distance', a: { entity: oe, point: 'self' }, b: { entity: ce, point: 'self' }, value });
      }
    } else if ((o.kind === 'arc' || o.kind === 'circle') && c.kind === o.kind) {
      push({ kind: 'concentric', a: o.id, b: c.id });
      const centre = at(o.center);
      if (!centre) continue;
      const radiusOf = (e: FlatEntity): number | undefined => {
        if (e.kind === 'circle') return e.radius;
        if (e.kind !== 'arc') return undefined;
        const s = at(e.start);
        return s ? Math.hypot(s.x - centre.x, s.y - centre.y) : undefined;
      };
      const r0 = radiusOf(o);
      const r1 = radiusOf(c);
      if (r0 === undefined || r1 === undefined) continue;
      // The helpers, named by the offset and the pair: the line L from the centre, held horizontal; A on the original and B
      // on the copy, both on L; the signed x-distance AB is the offset. The copy's radius then differs from the original's by value.
      const hk = `${id}#${pairIndex}`;
      const L = `${hk}:L`;
      const A = `${hk}:A`;
      const B = `${hk}:B`;
      helpers.push({ id: A, kind: 'point', x: centre.x + r0, y: centre.y });
      helpers.push({ id: B, kind: 'point', x: centre.x + r1, y: centre.y });
      helpers.push({ id: L, kind: 'line', start: o.center, end: A });
      push({ kind: 'horizontal', line: L });
      push({ kind: 'pointOnCurve', point: { entity: A, point: 'self' }, curve: o.id });
      push({ kind: 'pointOnCurve', point: { entity: B, point: 'self' }, curve: c.id });
      push({ kind: 'pointOnCurve', point: { entity: B, point: 'self' }, curve: L });
      // Signed along L, so the copy is on the side of its side: outside for side -1 (the copy's radius is r0 + value), inside for
      // side +1 (r0 - value). An unsigned distance has a second root on the other side of the original, which the solver can take.
      push({ kind: 'horizontalDistance', a: { entity: A, point: 'self' }, b: { entity: B, point: 'self' }, value: -p.side * value });
      if (o.kind === 'arc' && c.kind === 'arc') {
        const ends: [string, string][] = [
          [o.start, c.start],
          [o.end, c.end],
        ];
        for (const [oe, ce] of ends) {
          const free = (refs.get(ce) ?? 0) <= 1 && !joined.has(ce);
          if (!free) continue;
          // The copy's end lies on the ray from the centre through the original's end. An arc's end is already on its circle,
          // so the ray alone fixes its angle, and its radius is the copy's (no second relation that would be redundant).
          const ray = `${hk}:${oe}`;
          helpers.push({ id: ray, kind: 'line', start: o.center, end: oe });
          push({ kind: 'pointOnCurve', point: { entity: ce, point: 'self' }, curve: ray });
        }
      }
    }
  }
  return { entities: helpers, constraints: out };
}

/**
 * The solver's request for a sketch: its entities and enabled constraints, with the helper entities and constraints of its
 * offsets (ADR-013) and every size read from `values`. The helper entities are solver-only: they are not the sketch's
 * curves, so profiles ignore them. The regenerator and a drag both build the request here, so a drag solves what the
 * document solves.
 */
export function solveRequestOf(
  name: string,
  sketchEntities: SketchFeature['entities'],
  sketchConstraints: SketchFeature['constraints'],
  values: Env,
  extra: readonly ExtraSketchEntity[] = [],
  copied: ReadonlyMap<Id, CopiedEdge> = new Map(),
): { request: SolveRequest; helperIds: Set<Id> } {
  // P8-07: a copied edge's end points are pinned to their projection, and the copied line joins the request (copied-edges.ts).
  const pin = pinCopiedEdges(name, placeFixedPoints(name, sketchEntities, sketchConstraints, values), extra, copied);
  const entities: FlatEntity[] = [...pin.points, ...ellipsesOf(extra), ...pin.lines];
  const helperIds = new Set<Id>();
  const constraints: SolverConstraint[] = [...pin.constraints];
  for (const c of sketchConstraints) {
    if (!c.enabled) continue;
    try {
      if (c.constraint.kind === 'offset') {
        const parts = offsetParts(c.id, c.constraint, entities, sketchConstraints, values);
        entities.push(...parts.entities);
        for (const h of parts.entities) helperIds.add(h.id);
        constraints.push(...parts.constraints);
        continue;
      }
      constraints.push({ id: c.id, constraint: withDerivedInternal(toSolverKind(c.constraint, values), entities) });
    } catch (err) {
      if (err instanceof ExpressionError) {
        // Named by the sketch, not by the constraint's internal id: the user sees the sketch's name and the size's words.
        throw new FeatureFailure({ state: 'error', code: err.code, message: `${name}: ${err.message}`, span: err.span, constraintIds: [c.id] });
      }
      throw err;
    }
  }
  return { request: { entities, constraints }, helperIds };
}

/**
 * The solver's form of a sketch's ellipses (P8-07). Other extra kinds are refused by evalSketch before any solve, so they
 * never reach this.
 */
function ellipsesOf(extra: readonly ExtraSketchEntity[]): FlatEntity[] {
  const out: FlatEntity[] = [];
  for (const e of extra) {
    if (e.kind !== 'ellipse') continue;
    out.push({ id: e.id, kind: 'ellipse', center: e.center, majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation, ...(e.construction ? { construction: true } : {}) });
  }
  return out;
}

/** ADR-019: a point fixed at a stated place starts there, and the solver holds a fixed point where it starts. */
function placeFixedPoints(name: string, entities: SketchFeature['entities'], constraints: SketchFeature['constraints'], values: Env): SketchFeature['entities'] {
  const places = new Map<Id, { x: number; y: number }>();
  for (const c of constraints) {
    const k = c.constraint;
    if (!c.enabled || k.kind !== 'fixed' || !k.at || k.point.point !== 'self') continue;
    try {
      places.set(k.point.entity, { x: scalar(k.at.x, LENGTH, values), y: scalar(k.at.y, LENGTH, values) });
    } catch (err) {
      if (err instanceof ExpressionError) throw new FeatureFailure({ state: 'error', code: err.code, message: `${name}: the place of point ${k.point.entity}: ${err.message}`, constraintIds: [c.id] });
      throw err;
    }
  }
  return places.size === 0 ? entities : entities.map((e) => (e.kind === 'point' && places.has(e.id) ? { ...e, ...places.get(e.id)! } : e));
}

/** The values of the parameters by themselves, without building anything. */
export function parameterValues(doc: ModelDocument): ParameterValues {
  const graph = buildGraph(doc);
  const cycles = findCycles(graph);
  const cycleOf = new Map<string, string[]>();
  for (const c of cycles) for (const n of c) cycleOf.set(n, c);
  return evaluateParameters(doc, graph, new Set(cycles.flat()), cycleOf);
}

/** The request a drag of a sketch solves, built as the regenerator builds it, with the sizes of the document's parameters. */
export function sketchSolveRequest(
  doc: ModelDocument,
  sketch: { name: string; entities: SketchFeature['entities']; constraints: SketchFeature['constraints']; extraEntities?: SketchFeature['extraEntities'] },
): SolveRequest {
  return solveRequestOf(sketch.name, sketch.entities, sketch.constraints, parameterValues(doc).env, sketch.extraEntities ?? []).request;
}
