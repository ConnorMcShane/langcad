// Puts a body where it belongs by how it fits (ADR-024): first it is turned, then it is moved. The body turns about its own middle, so
// what the step does not say stays as near as it can to where it was drawn.
import type { V3 } from '../../contracts/kernel';
import { ANGLE, LENGTH } from '../../expr';
import type { AxisRef, PlaceFeature } from '../../schema/types';
import { axisFromRef, trackedForRef, type Axis } from '../axis';
import { fail, scalar, type EvalContext, type Outcome } from '../features';
import { faceSpot, planeSpotOf } from '../plane-spot';
import { applyPoint, rotation, type Transform } from '../transforms';
import { transformBody } from './body-transform';

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const times = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const plus = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const less = (a: V3, b: V3): V3 => plus(a, times(b, -1));
const ORIGIN: V3 = [0, 0, 0];
const ALONG = 1 - 1e-9;

/** The shortest turn that brings one direction onto another. Half a turn goes about a level axis, so what is left and right stays level. */
function onto(from: V3, to: V3): Transform {
  const c = dot(from, to);
  if (c > ALONG) return rotation(ORIGIN, [0, 0, 1], 0);
  let about = cross(from, to);
  if (c < -ALONG) about = Math.abs(from[2]) > 0.5 ? cross(from, [0, 1, 0]) : [0, 0, 1];
  const n = Math.hypot(...about);
  return rotation(ORIGIN, times(about, 1 / n), Math.acos(Math.max(-1, Math.min(1, c))));
}

export async function evalPlace(f: PlaceFeature, ctx: EvalContext): Promise<Outcome> {
  const owner = `Place "${f.name}"`;
  const step = { featureId: f.id, name: f.name, label: 'Place', target: f.target, copy: f.copy, cause: 'The body may not be a closed solid.' };
  return transformBody(step, ctx, (input) => {
    const line = (ref: AxisRef, tracked = input.tracked): Axis => axisFromRef(ref, owner, tracked, ctx);
    const hostOf = (ref: AxisRef): Axis => line(ref, ref.kind === 'edge' ? trackedForRef(ref.edge, ctx) : ref.kind === 'cylinder' ? trackedForRef(ref.face, ctx) : undefined);
    const face = f.touch && faceSpot(f.touch.face, ctx, owner, f.id);
    const on = f.touch && planeSpotOf(f.touch.on, ctx, owner, f.id);
    const own = f.line && line(f.line.axis);
    const to = f.line && hostOf(f.line.to);

    let turn = rotation(ORIGIN, [0, 0, 1], 0);
    const after = (next: Transform): void => {
      const cols = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const).map((e) => applyPoint(next, applyPoint(turn, e)));
      turn = { m: [0, 1, 2].flatMap((r) => cols.map((c) => c[r]!)) as unknown as Transform['m'], t: ORIGIN };
    };
    if (face && on) after(onto(face.normal, times(on.normal, -1)));
    if (own && to) {
      const now = applyPoint(turn, own.dir);
      // An axis has no front: the nearest of its two ways.
      const goal = dot(now, to.dir) < 0 ? times(to.dir, -1) : to.dir;
      if (on && dot(now, goal) < ALONG) {
        if (Math.abs(dot(now, on.normal)) > 1e-6 || Math.abs(dot(goal, on.normal)) > 1e-6) throw fail('PLACE_CONFLICT', `${owner}: with the face on that face, the two axes do not run the same way. Leave out the face or the axis, or choose others.`);
        const angle = Math.atan2(dot(cross(now, goal), on.normal), dot(now, goal));
        after(rotation(ORIGIN, on.normal, angle));
      } else after(onto(now, goal));
    }
    const about = on && (!to || Math.abs(dot(to.dir, on.normal)) > ALONG) ? on.normal : (to?.dir ?? on!.normal);
    if (f.turn) after(rotation(ORIGIN, about, scalar(f.turn, ANGLE, ctx.values)));

    const middle = times(plus(input.bounds.min as V3, input.bounds.max as V3), 0.5);
    let t = less(middle, applyPoint(turn, middle));
    const moved = (p: V3): V3 => plus(applyPoint(turn, p), t);
    if (own && to) {
      const off = less(to.point, moved(own.point));
      t = plus(t, less(off, times(to.dir, dot(off, to.dir))));
    }
    if (face && on) {
      const gap = f.gap ? scalar(f.gap, LENGTH, ctx.values) : 0;
      const by = gap - dot(less(moved(face.origin), on.origin), on.normal);
      if (to && Math.abs(dot(to.dir, on.normal)) < ALONG && Math.abs(by) > 1e-4) throw fail('PLACE_CONFLICT', `${owner}: the axis lies along the face, and the two cannot both be right: with the axes in line, the face is ${Number(Math.abs(by).toFixed(2))} mm from where it should be. Leave out the face, or change a size.`);
      t = plus(t, times(on.normal, by));
    }
    return { m: turn.m, t };
  });
}
