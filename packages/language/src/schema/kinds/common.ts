// Shared checks for the P7-00 step kinds. Every input is `unknown`: a file can hold anything, so each check
// tests the shape first and returns one sentence in plain words, or null when the value is fine.

import { ANGLE, DIMENSIONLESS, LENGTH, dimEquals, dimensionKind, type Dimension } from '../../expr/units';
import { evaluateQuantity } from '../../expr/evaluate';
import { referencedNames } from '../../expr/references';
import { ExpressionError } from '../../expr/ast';

export type Problems = string[];

/** The problems that are present: the nulls from the checks above are dropped. */
export function compact(list: readonly (string | null)[]): Problems {
  return list.filter((s): s is string => s !== null);
}

export const WORLD_AXES = ['X', 'Y', 'Z'] as const;
export const ORIGIN_PLANES = ['XY', 'YZ', 'XZ'] as const;
export const BODY_OPERATIONS = ['newBody', 'join', 'cut', 'intersect'] as const;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A non-empty id (a feature, body, sketch or sketch point). */
export function idProblem(v: unknown, what: string): string | null {
  return typeof v === 'string' && v.trim() !== '' ? null : `${what} is not named.`;
}

export function enumProblem(v: unknown, allowed: readonly string[], what: string): string | null {
  if (typeof v === 'string' && allowed.includes(v)) return null;
  const names = allowed.map((a) => `'${a}'`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names.join('');
  return `${what} must be ${list}.`;
}

export function boolProblem(v: unknown, what: string): string | null {
  return typeof v === 'boolean' ? null : `${what} must be yes or no.`;
}

/** A list with at least `min` entries. */
export function listProblem(v: unknown, what: string, min: number): string | null {
  if (!Array.isArray(v)) return `${what} is missing.`;
  if (v.length < min) return min === 1 ? `${what} needs at least one entry.` : `${what} needs at least ${min} entries.`;
  return null;
}

/** A list of ids: at least `min` entries, each named, none repeated. */
export function idListProblem(v: unknown, what: string, min: number): string | null {
  const list = listProblem(v, what, min);
  if (list) return list;
  const arr = v as unknown[];
  if (arr.some((x) => typeof x !== 'string' || x.trim() === '')) return `${what} must hold only named entries.`;
  if (new Set(arr).size !== arr.length) return `${what} lists the same entry twice.`;
  return null;
}

const EXAMPLE = { length: '10 mm', angle: '30 deg', number: '3' } as const;
const NOUN = { length: 'a length', angle: 'an angle', number: 'a plain number' } as const;

/**
 * A size as stored, { expr }. A literal is checked now: its kind, and its sign when `min` asks for one. An expression that
 * names a parameter is parsed now and checked when the feature is built, because the parameter's value is not known here.
 */
export function scalarProblem(v: unknown, what: string, want: keyof typeof EXAMPLE, min: 'positive' | 'zero' | 'any' = 'positive'): string | null {
  if (!isRecord(v) || typeof v.expr !== 'string' || v.expr.trim() === '') return `${what} needs a value, such as ${EXAMPLE[want]}.`;
  const expr = v.expr;
  try {
    if (referencedNames(expr).size > 0) return null;
  } catch (err) {
    return `${what}: ${err instanceof ExpressionError ? err.message : 'the expression cannot be read'}`;
  }
  let q: { value: number; dim: Dimension };
  try {
    q = evaluateQuantity(expr, new Map());
  } catch (err) {
    return `${what}: ${err instanceof ExpressionError ? err.message : 'the expression cannot be read'}`;
  }
  const expected = want === 'length' ? LENGTH : want === 'angle' ? ANGLE : DIMENSIONLESS;
  if (!dimEquals(q.dim, expected)) {
    const kind = dimensionKind(q.dim);
    if (kind === 'number') return `${what} needs a unit, such as ${EXAMPLE[want]}.`;
    const got = kind === 'length' ? 'a length' : kind === 'angle' ? 'an angle' : 'a value with another unit';
    return `${what} must be ${NOUN[want]}, such as ${EXAMPLE[want]}, not ${got}.`;
  }
  if (min === 'positive' && !(q.value > 0)) return `${what} must be greater than zero.`;
  if (min === 'zero' && !(q.value >= 0)) return `${what} cannot be negative.`;
  return null;
}

/** A topology reference, by provenance name only: the creator feature, the key, the kind of sub-shape and its cardinality. */
export function topoRefProblem(v: unknown, what: string): string | null {
  if (!isRecord(v)) return `${what} is not a face, edge or vertex reference.`;
  const feature = idProblem(v.featureId, `${what}: the feature it comes from`);
  if (feature) return feature;
  if (typeof v.key !== 'string' || v.key === '') return `${what}: its provenance name is missing.`;
  const type = enumProblem(v.type, ['face', 'edge', 'vertex'], `${what}: its type`);
  if (type) return type;
  const card = enumProblem(v.cardinality, ['one', 'many'], `${what}: its cardinality`);
  if (card) return card;
  if (!isRecord(v.fingerprint)) return `${what}: its fingerprint is missing.`;
  return null;
}

/** A plane: an origin plane, a reference plane feature, or a flat face of a body (with the body it is on). */
export function planeProblem(v: unknown, what: string): string | null {
  if (!isRecord(v)) return `${what} is not a plane.`;
  switch (v.kind) {
    case 'origin':
      return enumProblem(v.plane, ORIGIN_PLANES, `${what}`) ? `${what} must be the XY, YZ or XZ plane.` : null;
    case 'referencePlane':
      return idProblem(v.featureId, `${what}: its reference plane feature`);
    case 'face': {
      const body = idProblem(v.target, `${what}: its body`);
      if (body) return body;
      if (v.xAxis !== undefined && enumProblem(v.xAxis, WORLD_AXES, `${what}: its x axis`)) return `${what}: its x axis must be X, Y or Z.`;
      return topoRefProblem(v.face, `${what}: its face`);
    }
    default:
      return `${what} must be an origin plane, a reference plane or a face.`;
  }
}

/** An axis: an origin axis, an edge (its direction, or a circle's axis) or a cylindrical face (its axis). */
export function axisProblem(v: unknown, what: string): string | null {
  if (!isRecord(v)) return `${what} is not an axis.`;
  switch (v.kind) {
    case 'originAxis':
      return enumProblem(v.axis, WORLD_AXES, `${what}`) ? `${what} must be the X, Y or Z axis.` : null;
    case 'edge':
      return topoRefProblem(v.edge, `${what}: its edge`);
    case 'cylinder':
      return topoRefProblem(v.face, `${what}: its cylindrical face`);
    case 'sketchLine':
      return idProblem(v.sketchId, `${what}: its sketch`) ?? idProblem(v.lineId, `${what}: its line`);
    default:
      return `${what} must be an origin axis, an edge, a cylinder or a sketch line.`;
  }
}

/** The body operation and its target, as for an extrude. Any operation but new needs a target body. */
export function operationProblems(f: { readonly operation?: unknown; readonly target?: unknown }): Problems {
  const op = enumProblem(f.operation, BODY_OPERATIONS, 'The operation');
  if (op) return [op];
  if (f.operation !== 'newBody') {
    const t = idProblem(f.target, 'The body to change');
    if (t) return ['A join, cut or intersect needs the body it acts on.'];
  }
  return [];
}

/** Profiles as an extrude takes them: each names a sketch and a region of it, and the region has an outline. */
export function profilesProblems(v: unknown, what: string, min: number): Problems {
  const list = listProblem(v, what, min);
  if (list) return [list];
  const out: Problems = [];
  for (const p of v as unknown[]) {
    if (!isRecord(p)) {
      out.push(`${what} must hold regions.`);
      continue;
    }
    const sketch = idProblem(p.sketchId, `A region in ${what.toLowerCase()}: its sketch`);
    if (sketch) out.push(sketch);
    else if (!Array.isArray(p.outer) || p.outer.length === 0) out.push(`A region in ${what.toLowerCase()} has no outline selected yet.`);
  }
  return out;
}

/** P8-00. A list of face references, at least one, each one a face (its type is checked, not its geometry). */
export function faceRefsProblem(v: unknown, what: string): string | null {
  const list = listProblem(v, what, 1);
  if (list) return list;
  const arr = v as unknown[];
  for (let i = 0; i < arr.length; i++) {
    const bad = topoRefProblem(arr[i], `${what}, entry ${i + 1}`);
    if (bad) return bad;
    if ((arr[i] as { type?: unknown }).type !== 'face') return `${what} must hold only faces, and entry ${i + 1} is not a face.`;
  }
  return null;
}

/** P8-00. The sketch and the ordered curves of a rib or a surface: the sketch is named, and the curves are a list of named ids. */
export function sketchCurvesProblems(sketchId: unknown, curves: unknown, what: string): Problems {
  return compact([idProblem(sketchId, `The sketch of the ${what}`), idListProblem(curves, `The ${what} curves`, 1)]);
}
