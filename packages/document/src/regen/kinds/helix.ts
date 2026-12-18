// Regeneration of Helix (P7-02). A helix is a curve: it makes no body. Its evaluation checks the stored sizes in plain words,
// and `helixSpec` gives the sweep that follows it the helix in model coordinates. The kernel winds the helix about the axis,
// and starts it at origin + radius * helixStartDirection(axis), so a profile for the sweep sits there (the kernel's start
// points are tested in packages/kernel/test/helix.test.ts).

import { DIMENSIONLESS, LENGTH, type Dimension } from '../../expr';
import type { V3 } from '../../contracts/kernel';
import type { HelixFeature } from '../../schema/types';
import { outputOf, scalar, type EvalContext, type Outcome, fail, resolveAll } from '../features';
import { axisFromRef, trackedForRef } from '../axis';
import { unit } from '../transforms';

/** The helix in model coordinates, as the kernel's helix operation and the sweep path take it. */
export interface HelixSpec {
  readonly origin: V3;
  readonly axis: V3;
  readonly pitch: number;
  readonly turns: number;
  readonly radius: number;
  readonly endRadius?: number;
  readonly hand: 'right' | 'left';
}

/**
 * The X direction of the frame OCCT gives an axis (gp_Ax2). The kernel's helix starts along it: the start point is
 * origin + radius * this. Mirrors ax2XDir in packages/kernel/src/helix.ts.
 */
export function helixStartDirection(axis: V3): V3 {
  const [A, B, C] = axis;
  const a = Math.abs(A);
  const b = Math.abs(B);
  const c = Math.abs(C);
  let x: V3;
  if (b <= a && b <= c) x = a > c ? [-C, 0, A] : [C, 0, -A];
  else if (a <= b && a <= c) x = b > c ? [0, -C, B] : [0, C, -B];
  else x = a > b ? [-B, A, 0] : [B, -A, 0];
  const n = Math.hypot(x[0], x[1], x[2]);
  return [x[0] / n, x[1] / n, x[2] / n];
}

const TURNS: Dimension = DIMENSIONLESS;

/**
 * The helix a feature describes, in model coordinates. Throws a plain-words failure for a size that cannot make a helix:
 * a zero or negative pitch, radius or height, or a start that is not a circle. A circular edge gives its centre, axis and
 * radius. An axis gives the start radius about that axis (edges and cylinders need their body to be there).
 */
export function helixSpec(f: HelixFeature, ctx: EvalContext): HelixSpec {
  const owner = `helix "${f.name}"`;
  let origin: V3;
  let axis: V3;
  let radius: number;
  if (f.start.kind === 'radius') {
    radius = scalar(f.start.radius, LENGTH, ctx.values);
    if (!(radius > 0)) throw fail('NON_POSITIVE', `${owner}: the radius must be above zero`);
    const ref = f.start.axis;
    const tracked = ref.kind === 'originAxis' || ref.kind === 'sketchLine' ? undefined : ref.kind === 'edge' ? trackedForRef(ref.edge, ctx) : trackedForRef(ref.face, ctx);
    const a = axisFromRef(ref, owner, tracked, ctx);
    origin = a.point;
    axis = a.dir;
  } else {
    const tracked = trackedForRef(f.start.edge, ctx);
    if (!tracked) throw fail('EDGE_LOST', `${owner}: the circular edge it starts on is not in the model any more. Pick the edge again.`);
    const [index] = resolveAll([f.start.edge], tracked, ctx.resolve);
    const item = tracked.items.find((i) => i.kind === 'edge' && i.index === index);
    const fp = item?.fingerprint;
    if (!fp || fp.geom !== 'circle' || !fp.axis || !fp.location || fp.radius === undefined) {
      throw fail('NOT_CIRCLE', `${owner}: the edge it starts on is not a circle. Pick a circular edge, or a radius about an axis.`);
    }
    origin = [...fp.location] as V3;
    const u = unit([fp.axis[0]!, fp.axis[1]!, fp.axis[2]!]);
    if (!u) throw fail('AXIS_DEGENERATE', `${owner}: the circle has no axis`);
    axis = u;
    radius = fp.radius;
  }
  const pitch = scalar(f.pitch, LENGTH, ctx.values);
  if (!(pitch > 0)) throw fail('NON_POSITIVE', `${owner}: the pitch must be above zero`);
  let turns: number;
  if (f.size.kind === 'turns') {
    turns = scalar(f.size.turns, TURNS, ctx.values);
  } else {
    const height = scalar(f.size.height, LENGTH, ctx.values);
    if (!(height > 0)) throw fail('NON_POSITIVE', `${owner}: the height must be above zero`);
    turns = height / pitch;
  }
  if (!(turns > 0)) throw fail('NON_POSITIVE', `${owner}: the number of turns must be above zero`);
  let endRadius: number | undefined;
  if (f.endRadius !== undefined) {
    endRadius = scalar(f.endRadius, LENGTH, ctx.values);
    if (!(endRadius > 0)) throw fail('NON_POSITIVE', `${owner}: the end radius must be above zero`);
  }
  return { origin, axis, pitch, turns, radius, ...(endRadius !== undefined ? { endRadius } : {}), hand: f.hand };
}

/**
 * The curve a helix publishes for the view. It is the same spec the kernel and a sweep take, so the drawn line is the
 * path that is swept. The view samples it; the document keeps no drawing data.
 */
export type HelixCurve = HelixSpec;

/**
 * Points along a helix, in model coordinates, for drawing it. It follows the kernel's construction (packages/kernel/src/helix.ts):
 * the start is origin + radius * helixStartDirection(axis), the turn is in the hand's sense about the axis, and the radius
 * runs linearly from `radius` to `endRadius`. The first point is the start and the last is the top of the helix.
 */
export function helixPoints(h: HelixSpec, perTurn = 48): V3[] {
  const [ax, ay, az] = h.axis;
  const e1 = helixStartDirection(h.axis);
  // e2 = axis x e1, a quarter turn on from e1.
  const e2: V3 = [ay * e1[2] - az * e1[1], az * e1[0] - ax * e1[2], ax * e1[1] - ay * e1[0]];
  const sign = h.hand === 'left' ? -1 : 1;
  const height = h.turns * h.pitch;
  const end = h.endRadius ?? h.radius;
  const n = Math.max(8, Math.ceil(h.turns * perTurn));
  const pts: V3[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const theta = sign * 2 * Math.PI * h.turns * t;
    const r = h.radius + (end - h.radius) * t;
    const z = height * t;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    pts.push([
      h.origin[0] + z * ax + r * (c * e1[0] + s * e2[0]),
      h.origin[1] + z * ay + r * (c * e1[1] + s * e2[1]),
      h.origin[2] + z * az + r * (c * e1[2] + s * e2[2]),
    ]);
  }
  return pts;
}

export async function evalHelix(f: HelixFeature, ctx: EvalContext): Promise<Outcome> {
  const spec = helixSpec(f, ctx);
  return { state: { state: 'ok' }, out: outputOf([], { helix: spec }) };
}
