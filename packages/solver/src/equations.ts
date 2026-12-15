// Residuals and analytic gradients of the primitive equations in model.ts. Each row is zero when satisfied.
// Gradients are exact partial derivatives, written out by hand. analytic-derivatives.test.ts checks every one
// of them against central finite differences.
//
// Conventions: lines run from point a to point b (direction d = b - a). Dimensionless rows (parallel,
// perpendicular, point-on-line, tangency) are divided by line lengths, so their size reflects geometry, not
// the unit of the sketch. Angles are radians; angle residuals are wrapped into (-pi, pi].

import type { Eq, Ln, Model } from './model';

export interface Row {
  readonly value: number;
  /** Variable indices with a non-zero partial. Repeated indices add up. */
  readonly cols: readonly number[];
  readonly vals: readonly number[];
}

const TWO_PI = 2 * Math.PI;
const TINY = 1e-300;

export function wrapAngle(a: number): number {
  return a - TWO_PI * Math.round(a / TWO_PI);
}

class Acc {
  readonly cols: number[] = [];
  readonly vals: number[] = [];
  add(col: number, val: number): void {
    this.cols.push(col);
    this.vals.push(val);
  }
  row(value: number): Row {
    return { value, cols: this.cols, vals: this.vals };
  }
}

/** Adds a scalar gradient gd with respect to the direction vector of line ln (d = b - a). */
function addDir(acc: Acc, m: Model, ln: Ln, gdx: number, gdy: number): void {
  const A = m.points[ln.a]!.xi;
  const B = m.points[ln.b]!.xi;
  acc.add(B, gdx);
  acc.add(B + 1, gdy);
  acc.add(A, -gdx);
  acc.add(A + 1, -gdy);
}

/** Gradient of a function of the unit vector u, mapped to the (unnormalised) vector d of length L. */
function throughUnit(gx: number, gy: number, ux: number, uy: number, L: number): [number, number] {
  const dot = gx * ux + gy * uy;
  return [(gx - dot * ux) / L, (gy - dot * uy) / L];
}

function coords(m: Model, x: Float64Array, p: number): [number, number] {
  const q = m.points[p]!;
  return [x[q.xi]!, x[q.xi + 1]!];
}

function lineVec(m: Model, x: Float64Array, ln: Ln): { dx: number; dy: number; L: number; ux: number; uy: number } {
  const [ax, ay] = coords(m, x, ln.a);
  const [bx, by] = coords(m, x, ln.b);
  const dx = bx - ax, dy = by - ay;
  const L = Math.hypot(dx, dy);
  const Lg = Math.max(L, TINY);
  return { dx, dy, L: Lg, ux: dx / Lg, uy: dy / Lg };
}

interface Side {
  readonly val: number;
  readonly gP: [number, number];
  readonly gA: [number, number];
  readonly gB: [number, number];
}

/** Signed distance c/L of point P from line A-B, with its gradients for P, A and B. */
function side(m: Model, x: Float64Array, p: number, A: number, B: number): Side {
  const [px, py] = coords(m, x, p);
  const [ax, ay] = coords(m, x, A);
  const [bx, by] = coords(m, x, B);
  const dx = bx - ax, dy = by - ay;
  const L = Math.max(Math.hypot(dx, dy), TINY);
  const wx = px - ax, wy = py - ay;
  const c = dx * wy - dy * wx;
  const val = c / L;
  const gd0 = wy / L - (c * dx) / (L * L * L);
  const gd1 = -wx / L - (c * dy) / (L * L * L);
  return {
    val,
    gP: [-dy / L, dx / L],
    gB: [gd0, gd1],
    gA: [dy / L - gd0, -dx / L - gd1],
  };
}

function addSide(acc: Acc, m: Model, s: Side, p: number, A: number, B: number, scale: number): void {
  const pxi = m.points[p]!.xi, axi = m.points[A]!.xi, bxi = m.points[B]!.xi;
  acc.add(pxi, scale * s.gP[0]);
  acc.add(pxi + 1, scale * s.gP[1]);
  acc.add(axi, scale * s.gA[0]);
  acc.add(axi + 1, scale * s.gA[1]);
  acc.add(bxi, scale * s.gB[0]);
  acc.add(bxi + 1, scale * s.gB[1]);
}

/** Residual rows of one primitive equation at variable vector x. */
export function eqRows(m: Model, eq: Eq, x: Float64Array): Row[] {
  switch (eq.t) {
    case 'coinc': {
      const p = m.points[eq.p]!, q = m.points[eq.q]!;
      const ax = new Acc(), ay = new Acc();
      ax.add(p.xi, 1); ax.add(q.xi, -1);
      ay.add(p.xi + 1, 1); ay.add(q.xi + 1, -1);
      return [ax.row(x[p.xi]! - x[q.xi]!), ay.row(x[p.xi + 1]! - x[q.xi + 1]!)];
    }
    case 'hpp': {
      const p = m.points[eq.p]!, q = m.points[eq.q]!;
      const acc = new Acc();
      acc.add(p.xi + 1, 1); acc.add(q.xi + 1, -1);
      return [acc.row(x[p.xi + 1]! - x[q.xi + 1]!)];
    }
    case 'vpp': {
      const p = m.points[eq.p]!, q = m.points[eq.q]!;
      const acc = new Acc();
      acc.add(p.xi, 1); acc.add(q.xi, -1);
      return [acc.row(x[p.xi]! - x[q.xi]!)];
    }
    case 'par':
    case 'perp': {
      const a = lineVec(m, x, eq.a), b = lineVec(m, x, eq.b);
      const acc = new Acc();
      let gua: [number, number], gub: [number, number], value: number;
      if (eq.t === 'par') {
        value = a.ux * b.uy - a.uy * b.ux;
        gua = [b.uy, -b.ux];
        gub = [-a.uy, a.ux];
      } else {
        value = a.ux * b.ux + a.uy * b.uy;
        gua = [b.ux, b.uy];
        gub = [a.ux, a.uy];
      }
      const ga = throughUnit(gua[0], gua[1], a.ux, a.uy, a.L);
      const gb = throughUnit(gub[0], gub[1], b.ux, b.uy, b.L);
      addDir(acc, m, eq.a, ga[0], ga[1]);
      addDir(acc, m, eq.b, gb[0], gb[1]);
      return [acc.row(value)];
    }
    case 'eqlen': {
      const a = lineVec(m, x, eq.a), b = lineVec(m, x, eq.b);
      const acc = new Acc();
      addDir(acc, m, eq.a, a.ux, a.uy);
      const accB = new Acc();
      addDir(accB, m, eq.b, -b.ux, -b.uy);
      // Merge the two line gradients into one row.
      const cols = [...acc.cols, ...accB.cols];
      const vals = [...acc.vals, ...accB.vals];
      return [{ value: a.L - b.L, cols, vals }];
    }
    case 'eqrad': {
      const ca = m.curves[eq.a]!, cb = m.curves[eq.b]!;
      const acc = new Acc();
      acc.add(ca.r, 1); acc.add(cb.r, -1);
      return [acc.row(x[ca.r]! - x[cb.r]!)];
    }
    case 'onLine': {
      const s = side(m, x, eq.p, eq.l.a, eq.l.b);
      const acc = new Acc();
      addSide(acc, m, s, eq.p, eq.l.a, eq.l.b, 1);
      return [acc.row(s.val)];
    }
    case 'onCurve': {
      const cv = m.curves[eq.cv]!;
      const [px, py] = coords(m, x, eq.p);
      const [cx, cy] = coords(m, x, cv.c);
      const dx = px - cx, dy = py - cy;
      const L = Math.max(Math.hypot(dx, dy), TINY);
      const ux = dx / L, uy = dy / L;
      const acc = new Acc();
      const pxi = m.points[eq.p]!.xi, cxi = m.points[cv.c]!.xi;
      acc.add(pxi, ux); acc.add(pxi + 1, uy);
      acc.add(cxi, -ux); acc.add(cxi + 1, -uy);
      acc.add(cv.r, -1);
      return [acc.row(L - x[cv.r]!)];
    }
    case 'tanLine': {
      const cv = m.curves[eq.cv]!;
      const s = side(m, x, cv.c, eq.l.a, eq.l.b);
      const sign = s.val >= 0 ? 1 : -1;
      const acc = new Acc();
      addSide(acc, m, { ...s, gP: [sign * s.gP[0], sign * s.gP[1]], gA: [sign * s.gA[0], sign * s.gA[1]], gB: [sign * s.gB[0], sign * s.gB[1]] }, cv.c, eq.l.a, eq.l.b, 1);
      acc.add(cv.r, -1);
      return [acc.row(sign * s.val - x[cv.r]!)];
    }
    case 'tanCurves': {
      const A = m.curves[eq.a]!, B = m.curves[eq.b]!;
      const [c1x, c1y] = coords(m, x, A.c);
      const [c2x, c2y] = coords(m, x, B.c);
      const dx = c1x - c2x, dy = c1y - c2y;
      const D = Math.max(Math.hypot(dx, dy), TINY);
      const ux = dx / D, uy = dy / D;
      const acc = new Acc();
      const a1 = m.points[A.c]!.xi, a2 = m.points[B.c]!.xi;
      acc.add(a1, ux); acc.add(a1 + 1, uy);
      acc.add(a2, -ux); acc.add(a2 + 1, -uy);
      const r1 = x[A.r]!, r2 = x[B.r]!;
      if (!eq.internal) {
        acc.add(A.r, -1); acc.add(B.r, -1);
        return [acc.row(D - (r1 + r2))];
      }
      const s = r1 - r2 >= 0 ? 1 : -1;
      acc.add(A.r, -s); acc.add(B.r, s);
      return [acc.row(D - Math.abs(r1 - r2))];
    }
    case 'perpBis': {
      const [px, py] = coords(m, x, eq.p);
      const [ax, ay] = coords(m, x, eq.a);
      const [bx, by] = coords(m, x, eq.b);
      const dx = bx - ax, dy = by - ay;
      const L = Math.max(Math.hypot(dx, dy), TINY);
      const ex = px - ax, ey = py - ay, fx = px - bx, fy = py - by;
      const N = ex * ex + ey * ey - (fx * fx + fy * fy);
      const acc = new Acc();
      const pxi = m.points[eq.p]!.xi, axi = m.points[eq.a]!.xi, bxi = m.points[eq.b]!.xi;
      const k = N / (2 * L * L * L);
      acc.add(pxi, dx / L); acc.add(pxi + 1, dy / L);
      acc.add(axi, -ex / L + k * dx); acc.add(axi + 1, -ey / L + k * dy);
      acc.add(bxi, fx / L - k * dx); acc.add(bxi + 1, fy / L - k * dy);
      return [acc.row(N / (2 * L))];
    }
    case 'symLine': {
      const [p1x, p1y] = coords(m, x, eq.p1);
      const [p2x, p2y] = coords(m, x, eq.p2);
      const mx = (p1x + p2x) / 2, my = (p1y + p2y) / 2;
      // Row 1: the midpoint of p1-p2 lies on the axis. Implemented via the point-on-line row with the midpoint.
      const [ax, ay] = coords(m, x, eq.l.a);
      const [bx, by] = coords(m, x, eq.l.b);
      const dx = bx - ax, dy = by - ay;
      const L = Math.max(Math.hypot(dx, dy), TINY);
      const wx = mx - ax, wy = my - ay;
      const c = dx * wy - dy * wx;
      const val1 = c / L;
      const gM = [-dy / L, dx / L];
      const gd0 = wy / L - (c * dx) / (L * L * L);
      const gd1 = -wx / L - (c * dy) / (L * L * L);
      const acc1 = new Acc();
      const p1i = m.points[eq.p1]!.xi, p2i = m.points[eq.p2]!.xi;
      acc1.add(p1i, gM[0]! / 2); acc1.add(p1i + 1, gM[1]! / 2);
      acc1.add(p2i, gM[0]! / 2); acc1.add(p2i + 1, gM[1]! / 2);
      const Ai = m.points[eq.l.a]!.xi, Bi = m.points[eq.l.b]!.xi;
      acc1.add(Ai, dy / L - gd0); acc1.add(Ai + 1, -dx / L - gd1);
      acc1.add(Bi, gd0); acc1.add(Bi + 1, gd1);
      // Row 2: p1-p2 is perpendicular to the axis.
      const qx = p2x - p1x, qy = p2y - p1y;
      const sdot = qx * dx + qy * dy;
      const val2 = sdot / L;
      const acc2 = new Acc();
      acc2.add(p2i, dx / L); acc2.add(p2i + 1, dy / L);
      acc2.add(p1i, -dx / L); acc2.add(p1i + 1, -dy / L);
      const hx = qx / L - (sdot * dx) / (L * L * L);
      const hy = qy / L - (sdot * dy) / (L * L * L);
      acc2.add(Bi, hx); acc2.add(Bi + 1, hy);
      acc2.add(Ai, -hx); acc2.add(Ai + 1, -hy);
      return [acc1.row(val1), acc2.row(val2)];
    }
    case 'symPt': {
      const p1 = m.points[eq.p1]!, p2 = m.points[eq.p2]!, c = m.points[eq.c]!;
      const [p1x, p1y] = coords(m, x, eq.p1);
      const [p2x, p2y] = coords(m, x, eq.p2);
      const [cx, cy] = coords(m, x, eq.c);
      const ax = new Acc(), ay = new Acc();
      ax.add(p1.xi, 1); ax.add(p2.xi, 1); ax.add(c.xi, -2);
      ay.add(p1.xi + 1, 1); ay.add(p2.xi + 1, 1); ay.add(c.xi + 1, -2);
      return [ax.row(p1x + p2x - 2 * cx), ay.row(p1y + p2y - 2 * cy)];
    }
    case 'angle': {
      const a = lineVec(m, x, eq.a), b = lineVec(m, x, eq.b);
      const c = a.dx * b.dy - a.dy * b.dx;
      const s = a.dx * b.dx + a.dy * b.dy;
      const R = Math.max(c * c + s * s, TINY);
      const phi = Math.atan2(c, s);
      // d(phi)/d(da) = (s/R)(b.y, -b.x) + (-c/R)(b.x, b.y); d(phi)/d(db) = (s/R)(-a.y, a.x) + (-c/R)(a.x, a.y)
      const gda: [number, number] = [(s / R) * b.dy - (c / R) * b.dx, -(s / R) * b.dx - (c / R) * b.dy];
      const gdb: [number, number] = [-(s / R) * a.dy - (c / R) * a.dx, (s / R) * a.dx - (c / R) * a.dy];
      const acc = new Acc();
      addDir(acc, m, eq.a, gda[0], gda[1]);
      addDir(acc, m, eq.b, gdb[0], gdb[1]);
      return [acc.row(wrapAngle(phi - eq.theta))];
    }
    case 'radius': {
      const cv = m.curves[eq.cv]!;
      const acc = new Acc();
      acc.add(cv.r, 1);
      return [acc.row(x[cv.r]! - eq.value)];
    }
    case 'diameter': {
      const cv = m.curves[eq.cv]!;
      const acc = new Acc();
      acc.add(cv.r, 2);
      return [acc.row(2 * x[cv.r]! - eq.value)];
    }
    case 'dist': {
      const [px, py] = coords(m, x, eq.p);
      const [qx, qy] = coords(m, x, eq.q);
      const dx = qx - px, dy = qy - py;
      const L = Math.max(Math.hypot(dx, dy), TINY);
      const ux = dx / L, uy = dy / L;
      const acc = new Acc();
      const pi = m.points[eq.p]!.xi, qi = m.points[eq.q]!.xi;
      acc.add(qi, ux); acc.add(qi + 1, uy);
      acc.add(pi, -ux); acc.add(pi + 1, -uy);
      return [acc.row(L - eq.d)];
    }
    case 'distLine': {
      const s = side(m, x, eq.p, eq.l.a, eq.l.b);
      const sign = s.val >= 0 ? 1 : -1;
      const acc = new Acc();
      addSide(acc, m, { ...s, gP: [sign * s.gP[0], sign * s.gP[1]], gA: [sign * s.gA[0], sign * s.gA[1]], gB: [sign * s.gB[0], sign * s.gB[1]] }, eq.p, eq.l.a, eq.l.b, 1);
      return [acc.row(Math.abs(s.val) - eq.d)];
    }
    case 'hdiff':
    case 'vdiff': {
      const off = eq.t === 'hdiff' ? 0 : 1;
      const p = m.points[eq.p]!, q = m.points[eq.q]!;
      const acc = new Acc();
      acc.add(q.xi + off, 1);
      acc.add(p.xi + off, -1);
      return [acc.row(x[q.xi + off]! - x[p.xi + off]! - eq.d)];
    }
    case 'fix': {
      const p = m.points[eq.p]!;
      const ax = new Acc(), ay = new Acc();
      ax.add(p.xi, 1);
      ay.add(p.xi + 1, 1);
      return [ax.row(x[p.xi]! - eq.x), ay.row(x[p.xi + 1]! - eq.y)];
    }
    case 'arcRules': {
      const cv = m.curves[eq.cv]!;
      const C = m.points[cv.c]!, r = x[cv.r]!;
      const out: Row[] = [];
      for (const [pIdx, angIdx] of [[cv.s, cv.asi], [cv.e, cv.aei]] as const) {
        const P = m.points[pIdx]!;
        const ang = x[angIdx]!;
        const co = Math.cos(ang), si = Math.sin(ang);
        const sx = new Acc(), sy = new Acc();
        sx.add(P.xi, 1); sx.add(C.xi, -1); sx.add(cv.r, -co); sx.add(angIdx, r * si);
        sy.add(P.xi + 1, 1); sy.add(C.xi + 1, -1); sy.add(cv.r, -si); sy.add(angIdx, -r * co);
        out.push(sx.row(x[P.xi]! - x[C.xi]! - r * co));
        out.push(sy.row(x[P.xi + 1]! - x[C.xi + 1]! - r * si));
      }
      return out;
    }
  }
}

/** Residual rows of every equation in the model, in order. */
export function allRows(m: Model, x: Float64Array): { cid: string; row: Row }[] {
  const out: { cid: string; row: Row }[] = [];
  for (const e of m.eqs) for (const row of eqRows(m, e.eq, x)) out.push({ cid: e.cid, row });
  return out;
}

/** Largest absolute residual over every equation in the model. */
export function maxResidual(m: Model, x: Float64Array): number {
  let worst = 0;
  for (const e of m.eqs) {
    for (const row of eqRows(m, e.eq, x)) {
      const a = Math.abs(row.value);
      if (!(a <= worst)) worst = Number.isNaN(a) ? Infinity : a;
    }
  }
  return worst;
}
