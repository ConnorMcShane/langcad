/**
 * Centre-to-centre slot geometry: two straight sides joined by two semicircular
 * ends. Pure maths. The sides are tangent to both end arcs.
 */
import type { ArcCurve } from './curves';
import { add, angleOf, perp, scale, sub, unit, type Vec2 } from './vec2';

export interface SlotGeometry {
  readonly c1: Vec2;
  readonly c2: Vec2;
  /** Side that joins the centres on the +n side. */
  readonly topStart: Vec2;
  readonly topEnd: Vec2;
  /** Side on the -n side, running from c2 back to c1. */
  readonly bottomStart: Vec2;
  readonly bottomEnd: Vec2;
  /** Semicircle around c1, from the +n side to the -n side, away from c2. */
  readonly arc1: ArcCurve;
  /** Semicircle around c2, from the -n side to the +n side, away from c1. */
  readonly arc2: ArcCurve;
}

/**
 * Slot with centres c1 and c2 and end radius r. The side is chosen by `side`:
 * the slot sits on the side of the axis that `side` lies on. Null when the
 * centres coincide or the radius is zero.
 */
export function slotGeometry(c1: Vec2, c2: Vec2, r: number, side: Vec2): SlotGeometry | null {
  const axis = sub(c2, c1);
  if (Math.hypot(axis.x, axis.y) < 1e-9 || r < 1e-9) return null;
  const u = unit(axis);
  let n = perp(u);
  if ((side.x - c1.x) * n.x + (side.y - c1.y) * n.y < 0) n = scale(n, -1);
  const topStart = add(c1, scale(n, r));
  const topEnd = add(c2, scale(n, r));
  const bottomStart = add(c2, scale(n, -r));
  const bottomEnd = add(c1, scale(n, -r));
  const arc1: ArcCurve = { kind: 'arc', c: c1, r, a0: angleOf(n), sweep: Math.PI };
  const arc2: ArcCurve = { kind: 'arc', c: c2, r, a0: angleOf(scale(n, -1)), sweep: Math.PI };
  return { c1, c2, topStart, topEnd, bottomStart, bottomEnd, arc1, arc2 };
}

/** Signed distance from p to the slot axis. Positive on the left of c1 -> c2 (the +n side). */
export function signedAxisOffset(c1: Vec2, c2: Vec2, p: Vec2): number {
  const u = unit(sub(c2, c1));
  return (p.x - c1.x) * -u.y + (p.y - c1.y) * u.x;
}
