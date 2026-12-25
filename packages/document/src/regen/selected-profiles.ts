// The outlines a step takes from a sketch, as curves for the kernel.

import {
  type DetectedLoop,
  type DetectedRegion,
  type Id,
  type LoopPiece,
  type PlaneFrame,
  type ProfileIssue,
  type ProfileRef,
  regionKey,
  sortedUnique,
} from '@cad/language';
import type { ProfileCurve, ProfileRegion } from '../contracts/kernel';
import type { RefIssue, SketchOutput } from './types';
import { type EvalContext, fail, FeatureFailure } from './step-context';

// ---------- profile selection ----------

function labelOf(piece: LoopPiece): string {
  return piece.count > 1 ? `lat:${piece.entity}.${piece.index}` : `lat:${piece.entity}`;
}

function toCurve(piece: LoopPiece): ProfileCurve {
  const label = labelOf(piece);
  const c = piece.curve;
  switch (c.kind) {
    case 'line':
      return { kind: 'line', label, start: c.start, end: c.end };
    case 'arc':
      return { kind: 'arc', label, center: c.center, radius: c.radius, startAngle: c.startAngle, sweep: c.sweep };
    case 'circle':
      return { kind: 'circle', label, center: c.center, radius: c.radius };
    case 'spline':
      return { kind: 'spline', label, points: c.points };
    case 'ellipse':
      return { kind: 'ellipse', label, center: c.center, majorRadius: c.majorRadius, minorRadius: c.minorRadius, rotation: c.rotation };
  }
}

function loopCurves(loop: DetectedLoop): ProfileCurve[] {
  return loop.pieces.map(toCurve);
}

function toProfileRegion(r: DetectedRegion): ProfileRegion {
  return { outer: loopCurves(r.outer), holes: r.holes.map(loopCurves) };
}

export interface SelectedProfile {
  readonly sketchId: Id;
  readonly frame: PlaneFrame;
  readonly regions: readonly ProfileRegion[];
  readonly sketch: SketchOutput;
}

/**
 * Matches each selection to a region of its sketch by the set of entity ids that bound it.
 * Never guesses: a missing region is 'lost', and a region that cannot be named uniquely is
 * 'ambiguous'. An open or self-intersecting loop that touches the selection is reported with
 * its own code.
 */
export function selectProfiles(profiles: readonly ProfileRef[], ctx: EvalContext): SelectedProfile {
  if (profiles.length === 0) throw fail('NO_PROFILE', 'no profile is selected');
  const sketchId = profiles[0]!.sketchId;
  if (profiles.some((p) => p.sketchId !== sketchId)) throw fail('PROFILE_MISMATCH', 'all profiles must come from one sketch');
  const sketch = ctx.upstream(sketchId)?.sketch;
  if (!sketch) throw fail('PROFILE_UNAVAILABLE', `sketch ${sketchId} is not available`);

  const regions: ProfileRegion[] = [];
  const issues: RefIssue[] = [];
  for (const p of profiles) {
    if (p.outer.length === 0) throw fail('NO_PROFILE', 'a profile has no outer loop selected');
    const key = regionKey(p.outer, p.holes);
    const selected = new Set(sortedUnique([...p.outer, ...p.holes.flat()]));
    const matches = sketch.regions.map((r, index) => ({ r, index })).filter(({ r }) => r.key === key);
    if (matches.length === 0) {
      const broken: ProfileIssue | undefined = sketch.issues.find((i) => i.entities.some((e) => selected.has(e)));
      if (broken) throw fail(broken.code, broken.message);
      issues.push({ ref: key, state: 'lost' });
      continue;
    }
    if (matches.length > 1 || matches[0]!.r.ambiguous) {
      issues.push({ ref: key, state: 'ambiguous', candidates: matches.map((m) => m.index) });
      continue;
    }
    regions.push(toProfileRegion(matches[0]!.r));
  }
  if (issues.length > 0) throw new FeatureFailure({ state: 'referenceIssue', issues });
  return { sketchId, frame: sketch.frame, regions, sketch };
}
