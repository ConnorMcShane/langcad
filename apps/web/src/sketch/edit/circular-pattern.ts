/**
 * Circular pattern (P3-04f): copies of picked points and circles spread round a centre point. For each picked hole the
 * plan adds, with relations the sketch already has:
 *   - a construction circle K about the centre, through the hole's centre (point on curve);
 *   - each copy's centre on K (point on curve), and each copy's circle equal in radius to the original's;
 *   - construction chords, each from a copy's centre to the next, all equal to the first chord. A full circle has one chord
 *     per copy (cyclic, so n equalities); a part of a circle has n-1 chords, and two radial construction lines from the
 *     centre to the first and the last copy, with one angle size between them.
 *   - the centre fixed, and each picked hole fixed, unless a fixed relation already holds it.
 * Counted by hand: N-1 copy angles against N-1 chord equalities (a full circle), so no way to move is left by the pattern.
 * Checked with the real solver in circular-pattern.test.ts. Pure: no document, no solver. The plan is one `add` batch.
 */
import type { ResolvedSketch } from '../geometry/resolve';
import type { Vec2 } from '../geometry/vec2';
import type { Id, IdSource, SketchBatch, SketchConstraint, SketchEntity } from '../model/types';

export interface CircularPatternInput {
  readonly sketch: ResolvedSketch;
  readonly entities: readonly SketchEntity[];
  /** The sketch's relations: a point already fixed is not fixed again. */
  readonly constraints: readonly SketchConstraint[];
  /** Points and circles to copy. A circle's copy is equal in radius to it. */
  readonly picks: readonly Id[];
  /** The centre of the pattern: a point. */
  readonly centre: Id;
  /** Copies, the original included (so 6 is five copies after it). At least 2; a full circle needs at least 3. */
  readonly count: number;
  /** The angle the copies spread over, in degrees. 360 is a full circle; less is a part of one. */
  readonly angle: number;
  readonly ids: IdSource;
}

export interface CircularPatternPlan {
  readonly batch: SketchBatch;
  /** Where each copy's centre is, for the preview. */
  readonly points: readonly Vec2[];
  /** The construction chords and radial lines, as pairs of points, for the preview. */
  readonly guides: readonly { readonly from: Vec2; readonly to: Vec2 }[];
  /** The construction circle about the centre through each original, for the preview. */
  readonly rings: readonly { readonly c: Vec2; readonly r: number }[];
}

const EPS = 1e-6;

export function planCircularPattern(input: CircularPatternInput): CircularPatternPlan | { error: string } {
  const { sketch, ids } = input;
  const n = input.count;
  if (!Number.isInteger(n) || n < 2) return { error: 'A pattern needs at least two copies: raise the count. The count is a whole number.' };
  if (!(input.angle > EPS) || input.angle > 360 + EPS) return { error: 'The angle must be more than 0 and at most 360 degrees.' };
  const full = Math.abs(input.angle - 360) < EPS;
  if (full && n < 3) return { error: 'A full circle needs at least three copies. For two, give an angle under 360 degrees.' };
  if (input.picks.length === 0) return { error: 'Pick the holes or points to pattern first.' };

  const byId = new Map(input.entities.map((e) => [e.id, e] as const));
  const C = sketch.points.get(input.centre);
  if (!C || byId.get(input.centre)?.kind !== 'point') return { error: 'Click the centre point of the pattern. It must be a point.' };

  type Anchor = { readonly pointId: Id; readonly circle?: { readonly id: Id; readonly radius: number }; readonly at: Vec2 };
  const anchors: Anchor[] = [];
  for (const id of input.picks) {
    const e = byId.get(id);
    if (!e) return { error: 'A picked piece is no longer in the sketch.' };
    if (e.kind === 'point') {
      if (e.id === input.centre) return { error: 'The centre cannot be one of the holes patterned.' };
      const at = sketch.points.get(e.id);
      if (!at) return { error: 'A picked point has no place.' };
      anchors.push({ pointId: e.id, at });
    } else if (e.kind === 'circle') {
      if (e.center === input.centre) return { error: 'The centre cannot be one of the holes patterned.' };
      const at = sketch.points.get(e.center);
      if (!at) return { error: 'A picked circle has no centre.' };
      anchors.push({ pointId: e.center, circle: { id: e.id, radius: e.radius }, at });
    } else {
      return { error: 'A circular pattern copies points and circles for now.' };
    }
  }
  for (const a of anchors) {
    if (Math.hypot(a.at.x - C.x, a.at.y - C.y) < 1e-3) return { error: 'A hole cannot sit on the centre of the pattern. Move it off the centre first.' };
  }

  const entities: SketchEntity[] = [];
  const constraints: SketchConstraint[] = [];
  const relate = (constraint: SketchConstraint['constraint']) => constraints.push({ id: ids.next('k'), enabled: true, constraint });
  const points: Vec2[] = [];
  const guides: { from: Vec2; to: Vec2 }[] = [];
  const rings: { c: Vec2; r: number }[] = [];

  // Points already fixed are not fixed again: a second fixed relation would be redundant.
  const fixed = new Set(input.constraints.filter((c) => c.enabled && c.constraint.kind === 'fixed').map((c) => (c.constraint as { point: { entity: Id } }).point.entity));
  const fixOnce = (pid: Id) => {
    if (fixed.has(pid)) return;
    fixed.add(pid);
    relate({ kind: 'fixed', point: { entity: pid, point: 'self' } });
  };
  fixOnce(input.centre);

  const step = (full ? 360 : input.angle) / (full ? n : n - 1);
  const stepRad = (step * Math.PI) / 180;
  for (const anchor of anchors) {
    fixOnce(anchor.pointId);
    const dx = anchor.at.x - C.x;
    const dy = anchor.at.y - C.y;
    const r = Math.hypot(dx, dy);
    const theta0 = Math.atan2(dy, dx);
    // The construction circle about the centre through this hole's centre.
    const kid = ids.next('c');
    entities.push({ id: kid, kind: 'circle', center: input.centre, radius: r, construction: true });
    relate({ kind: 'pointOnCurve', point: { entity: anchor.pointId, point: 'self' }, curve: kid });
    rings.push({ c: C, r });

    // centre[0] is the original; the rest are the copies, placed at their angles on the circle.
    const centre: Id[] = [anchor.pointId];
    const at: Vec2[] = [anchor.at];
    for (let k = 1; k < n; k++) {
      const a = theta0 + k * stepRad;
      const p = { x: C.x + r * Math.cos(a), y: C.y + r * Math.sin(a) };
      const pid = ids.next('p');
      centre.push(pid);
      at.push(p);
      points.push(p);
      entities.push({ id: pid, kind: 'point', x: p.x, y: p.y });
      relate({ kind: 'pointOnCurve', point: { entity: pid, point: 'self' }, curve: kid });
      if (anchor.circle) {
        const cid = ids.next('c');
        entities.push({ id: cid, kind: 'circle', center: pid, radius: anchor.circle.radius });
        relate({ kind: 'equal', a: cid, b: anchor.circle.id });
      }
    }

    // Chords: one per copy when the circle is full (cyclic), else one between each pair of neighbours.
    const chordCount = full ? n : n - 1;
    const chords: Id[] = [];
    for (let j = 0; j < chordCount; j++) {
      const from = centre[j]!;
      const to = centre[(j + 1) % n]!;
      const lid = ids.next('l');
      chords.push(lid);
      entities.push({ id: lid, kind: 'line', start: from, end: to, construction: true });
      guides.push({ from: at[j]!, to: at[(j + 1) % n]! });
    }
    for (let j = 1; j < chords.length; j++) relate({ kind: 'equal', a: chords[j]!, b: chords[0]! });

    if (!full) {
      // The arc is held by one angle between the radial lines to the first and the last copy.
      const r0 = ids.next('l');
      entities.push({ id: r0, kind: 'line', start: input.centre, end: anchor.pointId, construction: true });
      const r1 = ids.next('l');
      entities.push({ id: r1, kind: 'line', start: input.centre, end: centre[n - 1]!, construction: true });
      guides.push({ from: C, to: anchor.at }, { from: C, to: at[n - 1]! });
      relate({ kind: 'angle', a: r0, b: r1, value: { expr: `${input.angle} deg` } });
    }
  }
  return { batch: { entities, constraints, deferred: [] }, points, guides, rings };
}
