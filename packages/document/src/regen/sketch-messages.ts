// The sentences a user reads about a sketch that cannot be solved. Each sentence has one idea, names constraints by what
// they are with their values as the sketch evaluates them ("the 20 mm vertical distance"), and never shows an id. The
// solver's own wording is technical and goes in the detail field, which these functions do not produce.

import type { FlatEntity } from '@cad/language';
import type { SolveDiagnostic, SolveResult, SolverConstraintKind } from '../contracts/solver';

const round = (v: number): string => String(Number(v.toFixed(3)));
const mm = (v: number): string => `${round(v)} mm`;

/** What a constraint is, in plain words, with its evaluated value. */
export function describeConstraint(k: SolverConstraintKind): string {
  switch (k.kind) {
    case 'horizontal':
      return 'the horizontal constraint';
    case 'vertical':
      return 'the vertical constraint';
    case 'parallel':
      return 'the parallel constraint';
    case 'perpendicular':
      return 'the perpendicular constraint';
    case 'tangent':
      return 'the tangent constraint';
    case 'equal':
      return 'the equal constraint';
    case 'concentric':
      return 'the concentric constraint';
    case 'coincident':
      return 'the coincident constraint';
    case 'midpoint':
      return 'the midpoint constraint';
    case 'symmetric':
      return 'the symmetry constraint';
    case 'collinear':
      return 'the collinear constraint';
    case 'fixed':
      return 'the fixed-position constraint';
    case 'distance':
      return `the ${mm(k.value)} distance`;
    case 'horizontalDistance':
      return `the ${mm(k.value)} horizontal distance`;
    case 'verticalDistance':
      return `the ${mm(k.value)} vertical distance`;
    case 'angle':
      return `the ${round((k.value * 180) / Math.PI)} degree angle`;
    case 'radius':
      return `the ${mm(k.value)} radius`;
    case 'diameter':
      return `the ${mm(k.value)} diameter`;
    case 'distanceToLine':
      return `the ${mm(k.value)} distance from the line`;
    case 'distanceBetweenLines':
      return `the ${mm(k.value)} distance between the lines`;
    case 'pointOnCurve':
      return 'the point-on-curve constraint';

    default:
      return 'a constraint';
  }
}

/** What an entity is, in plain words. */
export function describeEntity(e: FlatEntity | undefined): string {
  if (!e) return 'an entity';
  switch (e.kind) {
    case 'point':
      return 'the point';
    case 'line':
      return 'the line';
    case 'circle':
      return 'the circle';
    case 'arc':
      return 'the arc';
    case 'spline':
      return 'the spline';
    default:
      return 'an entity';
  }
}

/** "A", "A and B", or "A, B and C". */
function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const SKETCH = 'The sketch cannot be solved:';

/** The sentences for the transient failures (see TRANSIENT_FEATURE_CODES). The limits and solver wording go in the detail. */
export const TOO_SLOW_SENTENCE = 'The sketch took too long to solve, so the solver was stopped and restarted.';
export const TIME_LIMIT_SENTENCE = 'The sketch took too long to solve, so the solver stopped before it could decide.';
export const SOLVER_STOPPED_SENTENCE = 'The solver stopped unexpectedly while it solved the sketch.';

/** The sentence for a proved conflict. `names` are the descriptions of the conflicting constraints. */
export function conflictSentence(names: readonly string[]): string {
  if (names.length === 0) return `${SKETCH} its constraints contradict each other.`;
  if (names.length === 1) return `${SKETCH} ${names[0]} contradicts the rest of the sketch.`;
  if (names.length === 2) return `${SKETCH} ${names[0]} and ${names[1]} contradict each other.`;
  return `${SKETCH} ${listWords(names)} cannot all hold together.`;
}

/** The sentence for an input the solver refuses. `names` and `entity` are plain descriptions. */
export function invalidSentence(diag: SolveDiagnostic, names: readonly string[], entity: string): string {
  const who = names[0];
  switch (diag.cause) {
    case 'reference':
      return who ? `${SKETCH} ${who} refers to an entity that is not in the sketch.` : `${SKETCH} a constraint refers to an entity that is not in the sketch.`;
    case 'combination':
      return who ? `${SKETCH} ${who} cannot be applied to ${entity}.` : `${SKETCH} a constraint cannot be applied to ${entity}.`;
    case 'value':
      return who ? `${SKETCH} ${who} has a value that is not allowed.` : `${SKETCH} a constraint has a value that is not allowed.`;
    case 'arc-endpoints':
      return `${SKETCH} the end points of ${entity} are not on its radius.`;
    default:
      return `${SKETCH} part of the sketch is not valid as drawn.`;
  }
}

/** The sentence for a solve that did not converge. The likely causes are one list, each with its plain reason. */
export function notConvergedSentence(suspects: readonly { id: string; reason: string }[], describe: (id: string) => string): string {
  const head = 'The sketch did not solve from its drawn positions, so nothing is proved.';
  if (suspects.length === 0) return head;
  const items = suspects.map((s) => `${describe(s.id)} (${s.reason})`).join('; ');
  return `${head} Likely causes, not proved: ${items}.`;
}

/** The technical wording of every diagnostic, for the detail field. */
export function technicalDetail(res: SolveResult): string {
  return res.diagnostics.map((d) => d.message).join(' ');
}

/**
 * The sentence for a result that is not solved (failed or invalid). `describe` gives a constraint's plain description by id,
 * and `entityOf` gives the solver entity by id (for "the arc" and similar).
 */
export function unsolvedSentence(
  res: SolveResult,
  describe: (id: string) => string,
  entityOf: (id: string) => FlatEntity | undefined = () => undefined,
): string {
  const invalid = res.diagnostics.find((d) => d.code === 'INVALID_INPUT');
  if (invalid) {
    const names = invalid.constraints.map(describe);
    const entity = describeEntity(invalid.entities?.map(entityOf).find((e) => e !== undefined));
    return invalidSentence(invalid, names, entity);
  }
  return notConvergedSentence(res.suspects ?? [], describe);
}
