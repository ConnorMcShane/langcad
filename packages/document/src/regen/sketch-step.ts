// The sketch step: solved, with its outlines found, and what to say when it cannot be solved.

import {
  curvesFromSolved,
  detectProfiles,
  ellipsesFromSolved,
  type ExtraSketchEntity,
  type FlatEntity,
  type ProfileAnalysis,
  type SketchFeature,
  textCurves,
} from '@cad/language';
import {
  conflictSentence,
  describeConstraint,
  SOLVER_STOPPED_SENTENCE,
  technicalDetail,
  TIME_LIMIT_SENTENCE,
  TOO_SLOW_SENTENCE,
  unsolvedSentence,
} from './sketch-messages';
import { isSketchSolverFailure, isSketchUnsupported, type SolverConstraint, type SolveResult } from '../contracts/solver';
import { copiedEdgesOf } from './copied-edges';
import type { SketchOutput } from './types';
import { type EvalContext, fail, FeatureFailure, type Outcome, unsupported } from './step-context';
import { planeFrame } from './planes';
import { changedConstraintIds, solveRequestOf } from './solver-request';
import { holdPlan, sizeConstraintIds, solveWithPlan } from './hold-plan';

/**
 * The sentence for a sketch the solver could not solve. Constraints are named by `describe` (what they are), and entities
 * by `entityOf`. Suspects appear in one list, and a guess is never called a proof (ADR-009).
 */
export function notSolvedMessage(
  res: SolveResult,
  describe: (id: string) => string = () => 'a constraint',
  entityOf: (id: string) => FlatEntity | undefined = () => undefined,
): string {
  return unsolvedSentence(res, describe, entityOf);
}

export async function evalSketch(f: SketchFeature, ctx: EvalContext): Promise<Outcome> {
  // P8-00 entities that are not built yet (text, copied edges) fail the sketch in plain words, and the features after it are
  // blocked. Ellipses are built (P8-07).
  const extra = f.extraEntities ?? [];
  const frame = planeFrame(f.plane, ctx);
  // P8-07: each copied edge is read from its body now, before the solve (a missing or curved edge fails the sketch here).
  const copied = copiedEdgesOf(f.name, frame, extra, ctx);
  const { request, helperIds } = solveRequestOf(f.name, f.entities, f.constraints, ctx.values, extra, copied);
  const entities: FlatEntity[] = [...request.entities];
  const constraints: SolverConstraint[] = [...request.constraints];
  // Plain names for the messages: what each constraint and entity is, from the request the solver sees.
  const described = new Map(constraints.map((c) => [c.id, describeConstraint(c.constraint)]));
  const describe = (id: string): string => described.get(id) ?? 'a constraint';
  const entityById = new Map(entities.map((e) => [e.id, e]));
  const entityOf = (id: string): FlatEntity | undefined => entityById.get(id);
  const previous = ctx.previousSolve(f.id);
  const changed = previous ? changedConstraintIds(previous, request) : ctx.sizesAreNew ? sizeConstraintIds(f) : [];
  let res: SolveResult;
  try {
    const plan = changed.length > 0 ? holdPlan(f, entities, constraints, changed) : null;
    res = await solveWithPlan(request, plan, (req) => ctx.solve(req, changed.length > 0 ? { changed } : undefined));
  } catch (err) {
    // A solver that cannot handle this sketch says so, and the feature is unsupported, not failed.
    if (isSketchUnsupported(err)) throw unsupported(`sketch: ${err.reason}`);
    // Too slow or stopped: the sketch is unchanged and nothing was proved, so the feature fails with a plain message.
    if (isSketchSolverFailure(err)) {
      const tooSlow = err.reason === 'TIMED_OUT';
      throw new FeatureFailure({
        state: 'error',
        code: tooSlow ? 'SKETCH_TOO_SLOW' : 'SKETCH_SOLVER_FAILED',
        message: tooSlow ? TOO_SLOW_SENTENCE : SOLVER_STOPPED_SENTENCE,
        detail: err.message,
      });
    }
    throw err;
  }
  if (res.status === 'conflicting') {
    const proof = res.diagnostics.find((d) => d.code === 'CONFLICT');
    throw new FeatureFailure({
      state: 'error',
      code: 'SKETCH_CONFLICT',
      message: conflictSentence(res.conflicting.map(describe)),
      detail: proof?.message,
      constraintIds: res.conflicting,
    });
  }
  if (res.status === 'failed') {
    const limit = res.diagnostics.find((d) => d.code === 'TIME_LIMIT');
    if (limit) throw new FeatureFailure({ state: 'error', code: 'SKETCH_TIME_LIMIT', message: TIME_LIMIT_SENTENCE, detail: limit.message });
    throw new FeatureFailure({
      state: 'error',
      code: 'SKETCH_NOT_SOLVED',
      message: unsolvedSentence(res, describe, entityOf),
      detail: technicalDetail(res),
    });
  }

  let analysis: ProfileAnalysis;
  try {
    analysis = detectProfiles(
      [...curvesFromSolved(entities.filter((e) => !helperIds.has(e.id)), res.points, res.radii), ...extra.filter((e): e is Extract<ExtraSketchEntity, { kind: 'text' }> => e.kind === 'text').flatMap((e) => {
        const anchor = res.points[e.anchor];
        if (!anchor) throw new Error(`Text "${e.value}" refers to missing anchor ${e.anchor}.`);
        return textCurves(e, anchor);
      })],
      ellipsesFromSolved(entities, res.points, res.ellipses),
    );
  } catch (err) {
    throw fail('SKETCH_INCOMPLETE', (err as Error).message);
  }
  const sketch: SketchOutput = {
    frame,
    request,
    status: res.status,
    dof: res.dof,
    redundant: res.redundant,
    diagnostics: res.diagnostics,
    mobility: res.mobility,
    points: res.points,
    radii: res.radii,
    ellipses: res.ellipses,
    regions: analysis.regions,
    issues: analysis.issues,
  };
  return { state: { state: 'ok' }, out: { bodies: new Map(), sketch } };
}
