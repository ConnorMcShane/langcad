// Fitting two parts together by clicking them (the Place dialog, ADR-024). Flat faces that are picked on the two parts meet, and round
// ones share their middle line. The order of the clicks does not matter, except that the first one says which part moves.

import { ANGLE, LENGTH, type AxisRef, type Id, type PlaceFeature, type TopoRef } from '@cad/document';
import { checkScalar, fail, nameCheck, type BuildContext, type BuildResult, type FieldErrors, type Pick } from './feature-forms';

export interface PlaceDraft {
  readonly kind: 'place';
  readonly name: string;
  /** The part that moves. Empty until the first click. */
  readonly moves: Id | '';
  readonly gap: string;
  readonly turn: string;
  readonly copy: boolean;
  /** What the program says with planes, axes or edges, which are not faces to pick. It stays until faces take its place. */
  readonly kept?: { readonly touch?: NonNullable<PlaceFeature['touch']>; readonly line?: NonNullable<PlaceFeature['line']> };
}

interface Side {
  readonly pick: Pick;
  readonly ref: TopoRef;
}
interface Pair {
  readonly own?: Side;
  readonly other?: Side;
}
/** The picks by what they do. `odd` are faces that are neither flat nor round. */
export interface Fit {
  readonly flat: Pair;
  readonly round: Pair;
  readonly odd: readonly Pick[];
}

export function defaultPlaceDraft(name: string): PlaceDraft {
  return { kind: 'place', name, moves: '', gap: '0 mm', turn: '0 deg', copy: false };
}

/** The faces a stored step was made with, to pick them again. A copy has the same names as its original, so each comes with its part. */
export function facesOfPlace(f: PlaceFeature): { readonly ref: TopoRef; readonly body?: Id }[] {
  const at = (ref: TopoRef, body?: Id) => ({ ref, ...(body !== undefined ? { body } : {}) });
  const touch = f.touch?.on.kind === 'face' ? [at(f.touch.face, f.target), at(f.touch.on.face, f.touch.on.target)] : [];
  const line = f.line?.axis.kind === 'cylinder' && f.line.to.kind === 'cylinder' ? [at(f.line.axis.face, f.target), at(f.line.to.face, f.line.target)] : [];
  return [...touch, ...line];
}

export function draftFromPlace(f: PlaceFeature): PlaceDraft {
  const touch = f.touch && f.touch.on.kind !== 'face' ? { touch: f.touch } : {};
  const line = f.line && (f.line.axis.kind !== 'cylinder' || f.line.to.kind !== 'cylinder') ? { line: f.line } : {};
  const kept = { ...touch, ...line };
  return {
    kind: 'place', name: f.name, moves: f.target, gap: f.gap?.expr ?? '0 mm', turn: f.turn?.expr ?? '0 deg', copy: f.copy,
    ...(Object.keys(kept).length > 0 ? { kept } : {}),
  };
}

/** Sorts the picks. A later pick takes the place of an earlier one that does the same. */
export function fitOf(d: PlaceDraft, picks: readonly Pick[], refOf: BuildContext['refOf']): Fit {
  const moves = d.moves || picks[0]?.bodyId;
  const found: { flat: { own?: Side; other?: Side }; round: { own?: Side; other?: Side } } = { flat: {}, round: {} };
  const odd: Pick[] = [];
  for (const pick of picks) {
    const ref = refOf(pick, 'face');
    const geom = ref?.fingerprint.geom;
    if (!ref || (geom !== 'plane' && geom !== 'cylinder')) odd.push(pick);
    else found[geom === 'plane' ? 'flat' : 'round'][pick.bodyId === moves ? 'own' : 'other'] = { pick, ref };
  }
  return { ...found, odd };
}

/** The picks that still count, in the order they were made. */
export function picksInUse<P extends Pick>(fit: Fit, picks: readonly P[]): P[] {
  const used = new Set([fit.flat.own, fit.flat.other, fit.round.own, fit.round.other].flatMap((s) => (s ? [s.pick] : [])));
  return picks.filter((p) => used.has(p) || fit.odd.includes(p));
}

/** How many of the two ways to fit are complete. */
export function pairsOf(fit: Fit): number {
  return [fit.flat, fit.round].filter((p) => p.own && p.other).length;
}

/** What to click next, or null when nothing is missing. */
export function nextClick(fit: Fit): string | null {
  const half = (p: Pair): boolean => !p.own !== !p.other;
  if (half(fit.flat)) return `Now click a flat face on ${fit.flat.own ? 'the other part' : 'the part that moves'}.`;
  if (half(fit.round)) return `Now click a round face on ${fit.round.own ? 'the other part' : 'the part that moves'}.`;
  return pairsOf(fit) > 0 ? null : 'Click a flat face or a round one on the part that moves, then the same kind on the part it goes to.';
}

export function buildPlace(d: PlaceDraft, picks: readonly Pick[], ctx: BuildContext): BuildResult<PlaceFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const fit = fitOf(d, picks, ctx.refOf);
  const { flat, round } = fit;
  const touch = flat.own && flat.other ? { face: flat.own.ref, on: { kind: 'face' as const, target: flat.other.pick.bodyId, face: flat.other.ref } } : d.kept?.touch;
  const axis = (s: Side): AxisRef => ({ kind: 'cylinder', face: s.ref });
  const line = round.own && round.other ? { axis: axis(round.own), to: axis(round.other), target: round.other.pick.bodyId } : d.kept?.line;
  const missing = nextClick(fit);
  if (fit.odd.length > 0) errors.faces = 'One of these faces is neither flat nor round. Take it out, and click another.';
  else if (missing && (picks.length > 0 || (!touch && !line))) errors.faces = missing;
  const gap = checkScalar(d.gap, LENGTH, ctx.env);
  if (touch && !gap.ok) errors.offset = gap.message;
  const turn = checkScalar(d.turn, ANGLE, ctx.env);
  if (!turn.ok) errors.angle = turn.message;
  const target = d.moves || picks[0]?.bodyId;
  if (Object.keys(errors).length > 0 || !target) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId, name: d.name.trim(), kind: 'place', suppressed: ctx.doc.features.find((f) => f.id === ctx.featureId)?.suppressed ?? false, target,
      ...(touch ? { touch } : {}),
      ...(line ? { line } : {}),
      // A parameter is kept also when it is zero now.
      ...(touch && gap.ok && !isZero(d.gap) ? { gap: { expr: gap.expr } } : {}),
      ...(turn.ok && !isZero(d.turn) ? { turn: { expr: turn.expr } } : {}),
      copy: d.copy,
    },
  };
}

const isZero = (text: string): boolean => /^\s*-?0*\.?0*\s*(mm|deg)?\s*$/.test(text);
