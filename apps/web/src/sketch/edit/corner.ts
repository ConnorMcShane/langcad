/**
 * Fillet and chamfer at the corners where two lines meet. Pure geometry and an edit plan: the tool picks the corners and
 * reads the size, and the edit engine (rebuild.ts) cuts the lines. A fillet is an arc tangent to both lines at its ends;
 * a chamfer is a straight line between the two cut points. Several corners in one edit share one size: the first
 * carries it, and the others are made equal to it.
 */
import { add, angleOf, ccwSweep, dist, dot, scale, sub, unit, type Vec2 } from '../geometry/vec2';
import type { Curve, LineCurve } from '../geometry/curves';
import type { ResolvedSketch } from '../geometry/resolve';
import type { Id, IdSource, ScalarInput, SketchConstraint, SketchEntity } from '../model/types';
import { buildEdit, type EditModel, type EditOutcome, type EditReplacement } from './rebuild';

export type CornerKind = 'fillet' | 'chamfer';

/** Two lines that meet at one corner, in the order the user picked them. */
export interface CornerPick {
  readonly a: Id;
  readonly b: Id;
}

export interface CornerSize {
  readonly kind: CornerKind;
  /** The radius for a fillet, or the length of the chamfer line, in mm. */
  readonly mm: number;
  /** The size as typed, when it is a name or a formula; otherwise a plain mm value is used. */
  readonly expr?: string;
}

/** Where one corner is cut: the corner point, and the cut point on each line. */
export interface CornerCut {
  readonly corner: Vec2;
  readonly aCut: Vec2;
  readonly bCut: Vec2;
  /** The fillet centre, when the kind is a fillet. */
  readonly centre: Vec2 | null;
  /** The largest size that fits this corner, in mm. */
  readonly maxMm: number;
}

const EPS = 1e-6;

/** The two ends of a line, as ids and positions. */
function endsOf(model: EditModel, id: Id): { start: Id; end: Id } | null {
  const e = model.entities.find((x) => x.id === id);
  return e && e.kind === 'line' ? { start: e.start, end: e.end } : null;
}

/** Works out the cut for one corner. Returns the reason when the lines do not meet or the size cannot be made. */
export function cornerCut(sketch: ResolvedSketch, model: EditModel, pick: CornerPick, size: CornerSize): CornerCut | { error: string } {
  const ea = endsOf(model, pick.a);
  const eb = endsOf(model, pick.b);
  if (!ea || !eb || pick.a === pick.b) return { error: 'Pick two different lines that meet at a corner.' };
  // The ends that meet: one end of each line at the same point.
  let found: { aEnd: 'start' | 'end'; bEnd: 'start' | 'end' } | null = null;
  for (const aEnd of ['start', 'end'] as const) {
    for (const bEnd of ['start', 'end'] as const) {
      const pa = sketch.points.get(aEnd === 'start' ? ea.start : ea.end);
      const pb = sketch.points.get(bEnd === 'start' ? eb.start : eb.end);
      if (pa && pb && dist(pa, pb) < 1e-4) found = { aEnd, bEnd };
    }
  }
  if (!found) return { error: 'These lines do not meet at a corner, so there is nothing to round.' };
  const P = sketch.points.get(found.aEnd === 'start' ? ea.start : ea.end)!;
  const farA = sketch.points.get(found.aEnd === 'start' ? ea.end : ea.start)!;
  const farB = sketch.points.get(found.bEnd === 'start' ? eb.end : eb.start)!;
  const lenA = dist(P, farA);
  const lenB = dist(P, farB);
  const Ua = unit(sub(farA, P));
  const Ub = unit(sub(farB, P));
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(Ua, Ub))));
  if (theta < 1e-3 || theta > Math.PI - 1e-3) {
    return { error: 'The two lines are in one line or fold back on each other, so there is no corner to round.' };
  }
  const half = theta / 2;
  // A fillet of radius r sits t = r / tan(half) from the corner along each line; a chamfer of length L sits d = L / (2 sin half).
  const maxMm = size.kind === 'fillet' ? Math.min(lenA, lenB) * Math.tan(half) : 2 * Math.sin(half) * Math.min(lenA, lenB);
  const t = size.kind === 'fillet' ? size.mm / Math.tan(half) : size.mm / (2 * Math.sin(half));
  if (!(t > EPS) || t >= Math.min(lenA, lenB) - EPS) {
    return { error: `A ${size.kind === 'fillet' ? 'radius' : 'chamfer length'} of ${round(size.mm)} mm does not fit at this corner. The largest that does is ${round(maxMm - 1e-6)} mm.` };
  }
  const aCut = add(P, scale(Ua, t));
  const bCut = add(P, scale(Ub, t));
  const centre = size.kind === 'fillet' ? add(P, scale(unit(add(Ua, Ub)), size.mm / Math.sin(half))) : null;
  return { corner: P, aCut, bCut, centre, maxMm };
}

function round(v: number): string {
  return (Math.round(v * 100) / 100).toString();
}

/** The largest size that fits every corner, or the reason one of them cannot be made. */
export function largestFit(sketch: ResolvedSketch, model: EditModel, picks: readonly CornerPick[], kind: CornerKind): number | { error: string } {
  let best = Infinity;
  for (const p of picks) {
    const c = cornerCut(sketch, model, p, { kind, mm: 1e-3 });
    if ('error' in c) return c;
    best = Math.min(best, c.maxMm);
  }
  return best;
}

/**
 * Plans the fillets or chamfers. Each corner: its two lines are cut back to the cut points, a new arc (or line) joins
 * them, the arc is tangent to both lines, and the first arc carries the radius while the others are made equal to it.
 */
export function planCorners(
  sketch: ResolvedSketch,
  model: EditModel,
  picks: readonly CornerPick[],
  size: CornerSize,
  ids: IdSource,
): EditOutcome {
  if (picks.length === 0) return { error: 'Pick a corner, or two lines that meet at one.' };
  const cuts: { pick: CornerPick; cut: CornerCut }[] = [];
  for (const pick of picks) {
    const c = cornerCut(sketch, model, pick, size);
    if ('error' in c) return c;
    cuts.push({ pick, cut: c });
  }
  // Each line may be cut at both ends by different corners: the cuts on one line are gathered, then it is replaced once.
  const cutsOn = new Map<Id, { end: 'start' | 'end'; at: Vec2 }[]>();
  const addCut = (line: Id, end: 'start' | 'end', at: Vec2) => {
    cutsOn.set(line, [...(cutsOn.get(line) ?? []), { end, at }]);
  };
  for (const { pick, cut } of cuts) {
    addCut(pick.a, endAt(sketch, model, pick.a, cut.corner), cut.aCut);
    addCut(pick.b, endAt(sketch, model, pick.b, cut.corner), cut.bCut);
  }
  const replacements: EditReplacement[] = [];
  for (const [line, list] of cutsOn) {
    const e = model.entities.find((x) => x.id === line);
    if (!e || e.kind !== 'line') return { error: 'Fillet and chamfer work on lines.' };
    const a = sketch.points.get(e.start)!;
    const b = sketch.points.get(e.end)!;
    const startCut = list.find((c) => c.end === 'start');
    const endCut = list.find((c) => c.end === 'end');
    const curve: LineCurve = { kind: 'line', a: startCut ? startCut.at : a, b: endCut ? endCut.at : b };
    if (dist(curve.a, curve.b) < EPS) return { error: 'The corner is too small for that size.' };
    replacements.push({ id: line, pieces: [{ curve, keepStart: !startCut, keepEnd: !endCut }] });
  }
  const outcome = buildEdit(model, replacements, ids);
  if ('error' in outcome) return outcome;

  // The cut points are the new points the edit made. A fillet or chamfer joins to them by identity, so it needs no coincident relation.
  const newPoint = (at: Vec2): Id | null => {
    for (const p of outcome.addEntities) {
      if (p.kind === 'point' && Math.hypot(p.x - at.x, p.y - at.y) < 1e-6) return p.id;
    }
    for (const e of model.entities) {
      if (e.kind === 'point' && Math.hypot(e.x - at.x, e.y - at.y) < 1e-6) return e.id;
    }
    return null;
  };
  const addEntities: SketchEntity[] = [];
  const addConstraints: SketchConstraint[] = [];
  let firstArc: Id | null = null;
  let firstLine: Id | null = null;
  for (const { pick, cut } of cuts) {
    const sa = newPoint(cut.aCut);
    const sb = newPoint(cut.bCut);
    if (!sa || !sb) return { error: 'The corner could not be joined. Nothing was changed.' };
    const value: ScalarInput = { expr: size.expr ?? `${round(size.mm)} mm` };
    if (size.kind === 'fillet' && cut.centre) {
      const centreId = ids.next('p');
      addEntities.push({ id: centreId, kind: 'point', x: cut.centre.x, y: cut.centre.y });
      // The arc runs the short way from the cut on a to the cut on b.
      const aAng = angleOf(sub(cut.aCut, cut.centre));
      const bAng = angleOf(sub(cut.bCut, cut.centre));
      const forward = ccwSweep(aAng, bAng) <= Math.PI;
      const arcId = ids.next('a');
      addEntities.push({
        id: arcId,
        kind: 'arc',
        center: centreId,
        start: forward ? sa : sb,
        end: forward ? sb : sa,
      });
      addConstraints.push({ id: ids.next('c'), enabled: true, constraint: { kind: 'tangent', a: arcId, b: pick.a } });
      addConstraints.push({ id: ids.next('c'), enabled: true, constraint: { kind: 'tangent', a: arcId, b: pick.b } });
      if (firstArc === null) {
        firstArc = arcId;
        addConstraints.push({ id: ids.next('c'), enabled: true, constraint: { kind: 'radius', entity: arcId, value } });
      } else {
        addConstraints.push({ id: ids.next('c'), enabled: true, constraint: { kind: 'equal', a: firstArc, b: arcId } });
      }
    } else {
      const lineId = ids.next('l');
      addEntities.push({ id: lineId, kind: 'line', start: sa, end: sb });
      if (firstLine === null) {
        firstLine = lineId;
        addConstraints.push({
          id: ids.next('c'),
          enabled: true,
          constraint: { kind: 'distance', a: { entity: lineId, point: 'start' }, b: { entity: lineId, point: 'end' }, value },
        });
      } else {
        addConstraints.push({ id: ids.next('c'), enabled: true, constraint: { kind: 'equal', a: firstLine, b: lineId } });
      }
    }
  }
  return {
    removeIds: outcome.removeIds,
    addEntities: [...outcome.addEntities, ...addEntities],
    addConstraints: [...outcome.addConstraints, ...addConstraints],
    droppedSizes: outcome.droppedSizes,
  };
}

/** Which end of the line lies at the corner. */
function endAt(sketch: ResolvedSketch, model: EditModel, line: Id, corner: Vec2): 'start' | 'end' {
  const e = model.entities.find((x) => x.id === line);
  if (!e || e.kind !== 'line') return 'start';
  const s = sketch.points.get(e.start);
  return s && dist(s, corner) < 1e-4 ? 'start' : 'end';
}

/** The drawing of one corner for the preview: the fillet arc or the chamfer line, and the two corner pieces that go. */
export function cornerShape(cut: CornerCut, kind: CornerKind): { added: Curve; removals: LineCurve[] } {
  const removals: LineCurve[] = [
    { kind: 'line', a: cut.corner, b: cut.aCut },
    { kind: 'line', a: cut.corner, b: cut.bCut },
  ];
  if (kind === 'chamfer' || !cut.centre) return { added: { kind: 'line', a: cut.aCut, b: cut.bCut }, removals };
  const aAng = angleOf(sub(cut.aCut, cut.centre));
  const bAng = angleOf(sub(cut.bCut, cut.centre));
  const r = dist(cut.aCut, cut.centre);
  const forward = ccwSweep(aAng, bAng) <= Math.PI;
  const a0 = forward ? aAng : bAng;
  const sweep = forward ? ccwSweep(aAng, bAng) : ccwSweep(bAng, aAng);
  return { added: { kind: 'arc', c: cut.centre, r, a0, sweep }, removals };
}
