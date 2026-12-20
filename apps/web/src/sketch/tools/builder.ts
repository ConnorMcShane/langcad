/**
 * Builds the batch a tool commits. Points and lines take the snap that placed
 * them, and turn the implied relations into schema constraints. Relations the
 * schema cannot express yet are reported as deferred.
 */
import type { Vec2 } from '../geometry/vec2';
import type { ImpliedConstraint, SnapResult } from '../snap/types';
import type {
  DeferredConstraint,
  Id,
  IdSource,
  SketchBatch,
  SketchConstraint,
  SketchConstraintKind,
  SketchEntity,
  ScalarInput,
} from '../model/types';

/** Expression for a typed length in mm, as the schema stores dimensions. */
export function lengthExpr(mm: number): ScalarInput {
  return { expr: `${formatNumber(mm)} mm` };
}

export function angleExpr(deg: number): ScalarInput {
  return { expr: `${formatNumber(deg)} deg` };
}

function formatNumber(n: number): string {
  return Number(n.toFixed(6)).toString();
}

export class BatchBuilder {
  private readonly entities: SketchEntity[] = [];
  private readonly constraints: SketchConstraint[] = [];
  private readonly deferred: DeferredConstraint[] = [];
  private readonly suggested: Id[] = [];
  /** Snaps whose relations were recorded for a point of this batch, so deferImplied does not report them again. */
  private readonly usedSnaps = new Set<SnapResult>();

  constructor(private readonly ids: IdSource) {}

  /** A new point entity at p. Relations the snap implies at the point are recorded. */
  point(p: Vec2, snap?: SnapResult | null): Id {
    const id = this.ids.next('p');
    this.entities.push({ id, kind: 'point', x: p.x, y: p.y });
    if (snap) this.usedSnaps.add(snap);
    for (const imp of snap?.implies ?? []) this.pointImplied(id, imp);
    return id;
  }

  /** A line between two existing point ids. The snap that placed the end point adds its directional relations. */
  line(a: Id, b: Id, snap?: SnapResult | null, construction = false): Id {
    const id = this.ids.next('l');
    this.entities.push(construction ? { id, kind: 'line', start: a, end: b, construction: true } : { id, kind: 'line', start: a, end: b });
    for (const imp of snap?.implies ?? []) this.segmentImplied(id, imp);
    return id;
  }

  circle(centre: Id, radius: number, construction = false): Id {
    const id = this.ids.next('c');
    this.entities.push(construction ? { id, kind: 'circle', center: centre, radius, construction: true } : { id, kind: 'circle', center: centre, radius });
    return id;
  }

  /** P8-07. An ellipse about a centre point. The major radius and rotation are in mm and radians. */
  ellipse(centre: Id, majorRadius: number, minorRadius: number, rotation: number): Id {
    const id = this.ids.next('el');
    this.entities.push({ id, kind: 'ellipse', center: centre, majorRadius, minorRadius, rotation });
    return id;
  }

  text(anchor: Id, value: string, height = 10, font = 'Helvetiker', rotation = 0): Id {
    const id = this.ids.next('tx');
    this.entities.push({ id, kind: 'text', anchor, value, height, font, rotation });
    return id;
  }

  /** A spline interpolated through two or more sketch points. */
  spline(controlPoints: readonly Id[], construction = false): Id {
    const id = this.ids.next('sp');
    this.entities.push(construction ? { id, kind: 'spline', controlPoints: [...controlPoints], construction: true } : { id, kind: 'spline', controlPoints: [...controlPoints] });
    return id;
  }

  arc(centre: Id, start: Id, end: Id): Id {
    const id = this.ids.next('a');
    this.entities.push({ id, kind: 'arc', center: centre, start, end });
    return id;
  }

  constrain(constraint: SketchConstraintKind): void {
    this.constraints.push({ id: this.ids.next('k'), enabled: true, constraint });
  }

  /** A relation the pointer nearly met, which the drawing adds automatically. The host checks it with the solver. */
  suggest(constraint: SketchConstraintKind): void {
    const id = this.ids.next('k');
    this.constraints.push({ id, enabled: true, constraint });
    this.suggested.push(id);
  }

  /**
   * Records the relations a snap implies for a point that is not an entity (a
   * circle's third point, for example). They are reported as deferred.
   */
  deferImplied(snap: SnapResult | null | undefined): void {
    // A snap whose point is already an entity of this batch has been recorded for that point (see point).
    if (!snap || this.usedSnaps.has(snap)) return;
    for (const imp of snap.implies) {
      if (imp.kind === 'onEntity') this.deferred.push({ kind: 'onEntity', point: null, entity: imp.entity });
      else if (imp.kind === 'atOrigin') this.deferred.push({ kind: 'atOrigin', point: null, entity: null });
    }
  }

  /**
   * A point on a circle or arc that is not an entity (a three-point circle's
   * point, or the rim point of a centre-radius circle). Its snapped relation to
   * an existing point is point-on-curve: the schema cannot hold it until the
   * curve is an entity, so it is recorded as deferred and reported as not kept.
   * The point itself is stored exactly, with no literal radius, so resizing the
   * circle cannot contradict a constraint.
   */
  onRim(snap: SnapResult | null | undefined): void {
    for (const imp of snap?.implies ?? []) {
      if (imp.kind === 'coincident') this.deferred.push({ kind: 'onEntity', point: imp.with.entity, entity: null });
    }
  }

  build(): SketchBatch {
    // One relation can be recorded twice: once for the point it belongs to, and once from the snap.
    // Keep the entry that names the point, and report each relation once.
    const named = new Set(this.deferred.filter((d) => d.point !== null).map((d) => `${d.kind}|${d.entity ?? ''}`));
    const seen = new Set<string>();
    const deferred = this.deferred.filter((d) => {
      const rel = `${d.kind}|${d.entity ?? ''}`;
      if (d.point === null && named.has(rel)) return false;
      const key = `${rel}|${d.point ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { entities: [...this.entities], constraints: [...this.constraints], deferred, ...(this.suggested.length ? { suggested: [...this.suggested] } : {}) };
  }

  private pointImplied(pointId: Id, imp: ImpliedConstraint): void {
    switch (imp.kind) {
      case 'coincident':
        this.suggest({ kind: 'coincident', a: { entity: pointId, point: 'self' }, b: imp.with });
        return;
      case 'midpoint':
        this.suggest({ kind: 'midpoint', point: { entity: pointId, point: 'self' }, line: imp.line });
        return;
      case 'onEntity':
        // The point is an entity here, so the curve it lies on is stored as a point-on-curve relation.
        this.suggest({ kind: 'pointOnCurve', point: { entity: pointId, point: 'self' }, curve: imp.entity });
        return;
      case 'atOrigin':
        this.deferred.push({ kind: 'atOrigin', point: pointId, entity: null });
        return;
      default:
        // Direction relations belong to the segment, not the point. See segmentImplied.
        return;
    }
  }

  private segmentImplied(lineId: Id, imp: ImpliedConstraint): void {
    switch (imp.kind) {
      case 'horizontal':
        this.suggest({ kind: 'horizontal', line: lineId });
        return;
      case 'vertical':
        this.suggest({ kind: 'vertical', line: lineId });
        return;
      case 'parallel':
        this.suggest({ kind: 'parallel', a: lineId, b: imp.to });
        return;
      case 'perpendicular':
        this.suggest({ kind: 'perpendicular', a: lineId, b: imp.to });
        return;
      case 'tangent':
        this.suggest({ kind: 'tangent', a: lineId, b: imp.to });
        return;
      case 'collinear':
        this.suggest({ kind: 'collinear', a: lineId, b: imp.to });
        return;
      default:
        return;
    }
  }
}
