// Input validation. Runs before any lowering or solving. Every problem is reported in plain language with the
// ids involved, so the UI can show it next to the constraint or entity. A sketch with any error is not solved,
// and the caller's geometry stays as it was.

import { SKETCH_ORIGIN_ID } from './types';
import type {
  ConstraintKind,
  Diagnostic,
  Id,
  PointSel,
  SketchConstraint,
  SketchEntity,
  SketchInput,
} from './types';

export const MIN_LENGTH = 1e-7; // mm. Shorter lines, radii and arcs are degenerate.
/** Relative mismatch between an arc's end point distances from its centre that is still accepted. */
export const ARC_RADIUS_MISMATCH = 0.1;
/** Above this relative mismatch an accepted arc gets an 'arc-mismatch' warning. */
export const ARC_WARN_MISMATCH = 0.01;

const KIND_NAMES: Record<SketchEntity['kind'], string> = {
  point: 'point',
  line: 'line',
  circle: 'circle',
  arc: 'arc',
  spline: 'spline',
  ellipse: 'ellipse',
};

function err(code: Diagnostic['code'], message: string, constraintIds: readonly Id[] = [], entityIds: readonly Id[] = []): Diagnostic {
  return { severity: 'error', code, message, constraintIds, entityIds };
}

export function kindLabel(kind: ConstraintKind['kind']): string {
  switch (kind) {
    case 'coincident': return 'coincident';
    case 'horizontal': return 'horizontal';
    case 'vertical': return 'vertical';
    case 'parallel': return 'parallel';
    case 'perpendicular': return 'perpendicular';
    case 'tangent': return 'tangent';
    case 'equal': return 'equal';
    case 'concentric': return 'concentric';
    case 'midpoint': return 'midpoint';
    case 'symmetric': return 'symmetric';
    case 'collinear': return 'collinear';
    case 'fixed': return 'fixed';
    case 'distance': return 'distance';
    case 'horizontalDistance': return 'horizontal distance';
    case 'verticalDistance': return 'vertical distance';
    case 'angle': return 'angle';
    case 'radius': return 'radius';
    case 'diameter': return 'diameter';
  }
}

export function validateSketch(sketch: SketchInput): Diagnostic[] {
  const out: Diagnostic[] = [];
  const byId = new Map<Id, SketchEntity>();
  for (const e of sketch.entities) {
    if (byId.has(e.id)) {
      out.push(err('invalid-reference', `Two entities share the id '${e.id}'. Each entity needs its own id.`, [], [e.id]));
      continue;
    }
    byId.set(e.id, e);
  }
  const seenC = new Set<Id>();
  for (const c of sketch.constraints) {
    if (seenC.has(c.id)) out.push(err('invalid-reference', `Two constraints share the id '${c.id}'.`, [c.id]));
    seenC.add(c.id);
    if (byId.has(c.id)) {
      out.push(err('invalid-reference', `Constraint id '${c.id}' is also an entity id. Ids must be unique across entities and constraints.`, [c.id], [c.id]));
    }
  }

  const pointOk = (id: Id, owner: string, eids: Id[] = []): boolean => {
    const e = byId.get(id);
    if (!e) {
      out.push(err('invalid-reference', `${owner} uses point '${id}', which is not in the sketch.`, [], eids));
      return false;
    }
    if (e.kind !== 'point') {
      out.push(err('invalid-reference', `${owner} needs '${id}' to be a point, but it is a ${KIND_NAMES[e.kind]}.`, [], [id]));
      return false;
    }
    return true;
  };

  // Entity checks.
  for (const e of sketch.entities) {
    if (e.kind === 'point') {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) {
        out.push(err('invalid-value', `Point '${e.id}' has a coordinate that is not a finite number.`, [], [e.id]));
      }
    } else if (e.kind === 'line') {
      if (!pointOk(e.start, `Line '${e.id}'`, [e.id]) || !pointOk(e.end, `Line '${e.id}'`, [e.id])) continue;
      if (e.start === e.end) {
        out.push(err('degenerate-geometry', `Line '${e.id}' starts and ends at the same point '${e.start}'.`, [], [e.id]));
        continue;
      }
      const s = byId.get(e.start) as Extract<SketchEntity, { kind: 'point' }>;
      const t = byId.get(e.end) as Extract<SketchEntity, { kind: 'point' }>;
      if (Math.hypot(t.x - s.x, t.y - s.y) < MIN_LENGTH) {
        out.push(err('degenerate-geometry', `Line '${e.id}' has zero length: its end points '${e.start}' and '${e.end}' are in the same place.`, [], [e.id]));
      }
    } else if (e.kind === 'circle') {
      if (!pointOk(e.center, `Circle '${e.id}'`, [e.id])) continue;
      if (!Number.isFinite(e.radius) || e.radius < MIN_LENGTH) {
        out.push(err('invalid-value', `Circle '${e.id}' needs a positive radius, but it is ${e.radius} mm.`, [], [e.id]));
      }
    } else if (e.kind === 'arc') {
      const ok = pointOk(e.center, `Arc '${e.id}'`, [e.id]) && pointOk(e.start, `Arc '${e.id}'`, [e.id]) && pointOk(e.end, `Arc '${e.id}'`, [e.id]);
      if (!ok) continue;
      const c = byId.get(e.center) as Extract<SketchEntity, { kind: 'point' }>;
      const s = byId.get(e.start) as Extract<SketchEntity, { kind: 'point' }>;
      const t = byId.get(e.end) as Extract<SketchEntity, { kind: 'point' }>;
      if (e.start === e.end || e.start === e.center || e.end === e.center) {
        out.push(err('degenerate-geometry', `Arc '${e.id}' needs three different points: its centre, start and end.`, [], [e.id]));
        continue;
      }
      const rs = Math.hypot(s.x - c.x, s.y - c.y);
      const re = Math.hypot(t.x - c.x, t.y - c.y);
      if (rs < MIN_LENGTH || Math.hypot(t.x - s.x, t.y - s.y) < MIN_LENGTH) {
        out.push(err('degenerate-geometry', `Arc '${e.id}' has no sweep: its start and end are in the same place.`, [], [e.id]));
      } else if (Math.abs(rs - re) > ARC_RADIUS_MISMATCH * Math.max(rs, re)) {
        // A slightly unequal pair is accepted: the solver's arc rules pull both end points onto one radius. Only a
        // grossly inconsistent arc (more than 10% apart) is refused.
        // An input error: the arc as drawn is not an arc (its end points are not on one radius), so nothing is solved.
        out.push(err('arc-mismatch', `Arc '${e.id}' has end points at very different distances from its centre (${rs.toFixed(6)} mm and ${re.toFixed(6)} mm).`, [], [e.id]));
      }
      if (rs >= MIN_LENGTH && re >= MIN_LENGTH) {
        const gap = Math.abs(rs - re) / Math.max(rs, re);
        if (gap > ARC_WARN_MISMATCH && gap <= ARC_RADIUS_MISMATCH) {
          out.push({
            severity: 'warning',
            code: 'arc-mismatch',
            message: `Arc '${e.id}' has end points ${(gap * 100).toFixed(1)} percent apart from its centre distance (${rs.toFixed(4)} mm and ${re.toFixed(4)} mm). The solver will pull them onto one radius, which changes the arc.`,
            constraintIds: [],
            entityIds: [e.id],
          });
        }
      }
    } else if (e.kind === 'ellipse') {
      // P8-07. The centre is a point; the radii must be positive and the minor at most the major (ADR-015).
      if (!pointOk(e.center, `Ellipse '${e.id}'`, [e.id])) continue;
      const okMajor = Number.isFinite(e.majorRadius) && e.majorRadius >= MIN_LENGTH;
      const okMinor = Number.isFinite(e.minorRadius) && e.minorRadius >= MIN_LENGTH;
      if (!okMajor) out.push(err('invalid-value', `Ellipse '${e.id}' needs a positive major radius, but it is ${e.majorRadius} mm.`, [], [e.id]));
      if (!okMinor) out.push(err('invalid-value', `Ellipse '${e.id}' needs a positive minor radius, but it is ${e.minorRadius} mm.`, [], [e.id]));
      if (okMajor && okMinor && e.minorRadius > e.majorRadius) {
        out.push(err('invalid-value', `Ellipse '${e.id}' has a minor radius (${e.minorRadius} mm) larger than its major radius (${e.majorRadius} mm).`, [], [e.id]));
      }
      if (!Number.isFinite(e.rotation)) out.push(err('invalid-value', `Ellipse '${e.id}' has a rotation that is not a finite number.`, [], [e.id]));
    } else if (e.kind === 'spline') {
      if (e.controlPoints.length < 2) {
        out.push(err('invalid-value', `Spline '${e.id}' needs at least two control points.`, [], [e.id]));
      }
      if (new Set(e.controlPoints).size !== e.controlPoints.length) {
        out.push(err('invalid-reference', `Spline '${e.id}' lists the same control point twice.`, [], [e.id]));
      }
      for (const cp of e.controlPoints) pointOk(cp, `Spline '${e.id}'`, [e.id]);
    }
  }

  // Constraint checks. A turned-off constraint is not enforced, so a problem in it is a warning, not a blocking error.
  for (const sc of sketch.constraints) {
    const before = out.length;
    validateConstraint(sc);
    if (!sc.enabled) {
      for (let i = before; i < out.length; i++) {
        const d = out[i]!;
        if (d.severity === 'error') out[i] = { ...d, severity: 'warning', message: `${d.message} (The constraint is turned off, so it is not enforced.)` };
      }
    }
  }

  return out;

  function validateConstraint(sc: SketchConstraint): void {
    const k = sc.constraint;
    const cid = sc.id;
    const label = `Constraint '${cid}' (${kindLabel(k.kind)})`;

    const entity = (id: Id): SketchEntity | null => {
      const e = byId.get(id);
      if (!e) {
        out.push(err('invalid-reference', `${label} refers to '${id}', which is not in the sketch.`, [cid], []));
        return null;
      }
      return e;
    };
    const needKind = (id: Id, kinds: readonly SketchEntity['kind'][], what: string): SketchEntity | null => {
      const e = entity(id);
      if (!e) return null;
      if (!kinds.includes(e.kind)) {
        out.push(err('invalid-combination', `${label} needs ${what}, but '${id}' is a ${KIND_NAMES[e.kind]}.`, [cid], [id]));
        return null;
      }
      return e;
    };
    const sel = (s: PointSel): Id | null => {
      if (s.entity === SKETCH_ORIGIN_ID) {
        if (s.point !== 'self') {
          out.push(err('invalid-combination', `${label} selects the ${s.point} of the sketch origin. The origin is a point, so use 'self'.`, [cid]));
          return null;
        }
        return SKETCH_ORIGIN_ID;
      }
      const e = entity(s.entity);
      if (!e) return null;
      if (e.kind === 'point') {
        if (s.point !== 'self') {
          out.push(err('invalid-combination', `${label} selects the ${s.point} of point '${e.id}', but a point has no ${s.point}. Use 'self'.`, [cid], [e.id]));
          return null;
        }
        return e.id;
      }
      if (e.kind === 'line') {
        if (s.point !== 'start' && s.point !== 'end') {
          out.push(err('invalid-combination', `${label} selects the ${s.point} of line '${e.id}'. A line has a start and an end.`, [cid], [e.id]));
          return null;
        }
        return s.point === 'end' ? e.end : e.start;
      }
      if (e.kind === 'circle') {
        if (s.point !== 'center') {
          out.push(err('invalid-combination', `${label} selects the ${s.point} of circle '${e.id}'. Only its centre can be used.`, [cid], [e.id]));
          return null;
        }
        return e.center;
      }
      if (e.kind === 'arc') {
        if (s.point === 'self') {
          out.push(err('invalid-combination', `${label} selects arc '${e.id}' as a point. Use its centre, start or end.`, [cid], [e.id]));
          return null;
        }
        return s.point === 'center' ? e.center : s.point === 'end' ? e.end : e.start;
      }
      out.push(err('invalid-combination', `${label} cannot use spline '${e.id}' as a point. Use one of its control points.`, [cid], [e.id]));
      return null;
    };
    const finite = (v: number, what: string): boolean => {
      if (!Number.isFinite(v)) {
        out.push(err('invalid-value', `${label} has ${what} that is not a finite number (${v}).`, [cid]));
        return false;
      }
      return true;
    };
    const isCurve = (e: SketchEntity) => e.kind === 'line' || e.kind === 'circle' || e.kind === 'arc';
    const isRadial = (e: SketchEntity) => e.kind === 'circle' || e.kind === 'arc';
    const distinct = (a: Id, b: Id, what: string): boolean => {
      if (a === b) {
        out.push(err('invalid-combination', `${label} needs two different ${what}, but both are '${a}'.`, [cid], [a]));
        return false;
      }
      return true;
    };
    const curveOrLine = (id: Id, what: string): SketchEntity | null => {
      const e = entity(id);
      if (!e) return null;
      if (!isCurve(e)) {
        out.push(err('invalid-combination', `${label} needs ${what}, but '${id}' is a ${KIND_NAMES[e.kind]}.`, [cid], [id]));
        return null;
      }
      return e;
    };

    switch (k.kind) {
      case 'coincident': {
        if ('curve' in k) {
          sel(k.a);
          curveOrLine(k.curve, 'a line, circle or arc');
          return;
        }
        const a = sel(k.a), b = sel(k.b);
        if (a !== null && b !== null) distinct(a, b, 'points');
        return;
      }
      case 'horizontal':
      case 'vertical': {
        if ('line' in k) {
          needKind(k.line, ['line'], 'a line');
        } else {
          const a = sel(k.a), b = sel(k.b);
          if (a !== null && b !== null) distinct(a, b, 'points');
        }
        return;
      }
      case 'parallel':
      case 'perpendicular':
      case 'collinear': {
        const ea = needKind(k.a, ['line'], 'two lines');
        const eb = needKind(k.b, ['line'], 'two lines');
        if (ea && eb) distinct(k.a, k.b, 'lines');
        return;
      }
      case 'angle': {
        const ea = needKind(k.a, ['line'], 'two lines');
        const eb = needKind(k.b, ['line'], 'two lines');
        finite(k.value, 'an angle');
        if (ea && eb) distinct(k.a, k.b, 'lines');
        return;
      }
      case 'tangent': {
        const ea = curveOrLine(k.a, 'a line, circle or arc');
        const eb = curveOrLine(k.b, 'a line, circle or arc');
        if (!ea || !eb) return;
        if (!distinct(k.a, k.b, 'entities')) return;
        if (k.internal === true && !(isRadial(ea) && isRadial(eb))) {
          out.push(err('invalid-combination', `${label} sets internal tangency, which applies only to two circles or arcs.`, [cid], [k.a, k.b]));
        }
        if (ea.kind === 'line' && eb.kind === 'line') {
          const shares = [ea.start, ea.end].some((p) => p === eb.start || p === eb.end);
          if (!shares) {
            out.push(err('invalid-combination', `${label} joins two lines, which is only possible where they share an end point. '${ea.id}' and '${eb.id}' do not share one.`, [cid], [ea.id, eb.id]));
          }
        }
        return;
      }
      case 'equal': {
        const ea = curveOrLine(k.a, 'two lines or two circles/arcs');
        const eb = curveOrLine(k.b, 'two lines or two circles/arcs');
        if (!ea || !eb) return;
        if (!distinct(k.a, k.b, 'entities')) return;
        const bothLines = ea.kind === 'line' && eb.kind === 'line';
        const bothRadial = isRadial(ea) && isRadial(eb);
        if (!bothLines && !bothRadial) {
          out.push(err('invalid-combination', `${label} needs two lines or two circles/arcs. '${ea.id}' is a ${KIND_NAMES[ea.kind]} and '${eb.id}' is a ${KIND_NAMES[eb.kind]}.`, [cid], [ea.id, eb.id]));
        }
        return;
      }
      case 'concentric': {
        const ea = needKind(k.a, ['circle', 'arc'], 'two circles or arcs');
        const eb = needKind(k.b, ['circle', 'arc'], 'two circles or arcs');
        if (ea && eb) distinct(k.a, k.b, 'entities');
        return;
      }
      case 'midpoint': {
        const p = sel(k.point);
        const l = needKind(k.line, ['line'], 'a line');
        if (p !== null && l && l.kind === 'line') {
          if (p === l.start || p === l.end) {
            out.push(err('invalid-combination', `${label} puts point '${p}' at the midpoint of line '${l.id}', but '${p}' is one of the line's own end points.`, [cid], [l.id]));
          }
        }
        return;
      }
      case 'symmetric': {
        const a = sel(k.a), b = sel(k.b);
        if (a !== null && b !== null) distinct(a, b, 'points');
        if (typeof k.about === 'string') {
          needKind(k.about, ['line'], 'a line as the axis');
        } else {
          const c = sel(k.about);
          if (c !== null && a !== null && b !== null && (c === a || c === b)) {
            out.push(err('invalid-combination', `${label} mirrors a point about itself.`, [cid], []));
          }
        }
        return;
      }
      case 'fixed':
        sel(k.point);
        return;
      case 'distance': {
        if ('line' in k) {
          sel(k.a);
          needKind(k.line, ['line'], 'a line');
          finite(k.value, 'a distance');
          if (k.value < 0) out.push(err('invalid-value', `${label} has a negative distance (${k.value} mm). Distances cannot be negative.`, [cid]));
          return;
        }
        if (typeof k.a === 'string') {
          const lb = k as { readonly a: Id; readonly b: Id; readonly value: number };
          const ea = needKind(lb.a, ['line'], 'two lines');
          const eb = needKind(lb.b, ['line'], 'two lines');
          if (ea && eb) distinct(lb.a, lb.b, 'lines');
          finite(lb.value, 'a distance');
          if (lb.value < 0) out.push(err('invalid-value', `${label} has a negative distance (${lb.value} mm). Distances cannot be negative.`, [cid]));
          return;
        }
        const pp = k as { readonly a: PointSel; readonly b: PointSel; readonly value: number };
        const a = sel(pp.a), b = sel(pp.b);
        if (a !== null && b !== null) distinct(a, b, 'points');
        finite(pp.value, 'a distance');
        if (pp.value < 0) out.push(err('invalid-value', `${label} has a negative distance (${pp.value} mm). Distances cannot be negative.`, [cid]));
        return;
      }
      case 'horizontalDistance':
      case 'verticalDistance': {
        const a = sel(k.a), b = sel(k.b);
        if (a !== null && b !== null) distinct(a, b, 'points');
        finite(k.value, 'a distance');
        return;
      }
      case 'radius':
      case 'diameter': {
        const e = needKind(k.entity, ['circle', 'arc'], 'a circle or arc');
        finite(k.value, k.kind === 'radius' ? 'a radius' : 'a diameter');
        if (e && Number.isFinite(k.value) && k.value < MIN_LENGTH) {
          out.push(err('invalid-value', `${label} needs a positive value, but it is ${k.value} mm.`, [cid], [e.id]));
        }
        return;
      }
    }
  }
}

/** True when no diagnostic is an error. */
export function isValid(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.every((d) => d.severity !== 'error');
}
