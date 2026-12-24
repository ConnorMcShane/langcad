// An extrude whose profile turns as it goes: a worm, or a gear with slanted teeth. The kernel sweeps the profile along a line through
// the point it turns about. The faces get the names an extrude gives them, so a step after it does not know the difference.

import type { KernelOp, PlaneFrame, ProfileCurve, ProfileRegion, V3 } from '../../contracts/kernel';
import { LENGTH } from '../../expr';
import type { ExtrudeFeature, ExtrudeTwist } from '../../schema/types';
import { booleanStep, fail, scalar, sweepRegions, type EvalContext, type Solid } from '../features';
import { localToModel, yDirOf } from '../frames';

/** More than this many turns is a wrong lead, and would take minutes to build. */
const MOST_TURNS = 60;

/** The frame, turned about a line along its normal and moved along it, so that a place of the profile lies where the twist has it there. */
function turnedFrame(frame: PlaneFrame, about: readonly [number, number], angle: number, along: number): PlaneFrame {
  const y = yDirOf(frame);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [n, o] = [frame.normal, localToModel(frame, about)];
  const dir = (u: number, v: number): V3 => [0, 1, 2].map((k) => u * frame.xDir[k]! + v * y[k]!) as unknown as V3;
  const xDir = dir(c, s);
  const back = dir(-about[0] * c + about[1] * s, -about[0] * s - about[1] * c);
  return { origin: [0, 1, 2].map((k) => o[k]! + back[k]! + n[k]! * along) as unknown as V3, xDir, normal: n };
}

export async function twistedRegions(f: ExtrudeFeature, twist: ExtrudeTwist, sel: { readonly frame: PlaneFrame; readonly regions: readonly ProfileRegion[]; readonly sketchId: string }, range: { readonly from: number; readonly to: number }, ctx: EvalContext): Promise<Solid> {
  const about = ctx.upstream(sel.sketchId)?.sketch?.points[twist.about];
  if (!about) throw fail('TWIST_POINT', `extrude "${f.name}": the point its shape turns about is not in the sketch any more`);
  const lead = scalar(twist.lead, LENGTH, ctx.values);
  const length = range.to - range.from;
  if (!(Math.abs(lead) > 1e-6) || Math.abs(length / lead) > MOST_TURNS) throw fail('BAD_TWIST', `extrude "${f.name}": it would make ${Math.abs(lead) > 1e-6 ? Math.round(Math.abs(length / lead)) : 'endless'} turns, and ${MOST_TURNS} is the most`);
  const middle = [about.x, about.y] as const;
  // A round hole about the same point is the same at each height: cut straight, it stays a cylinder that a shaft or an axis can use.
  const straight = (loop: readonly ProfileCurve[]): boolean => loop.every((c) => c.kind === 'circle' && Math.hypot(c.center[0] - middle[0], c.center[1] - middle[1]) < 1e-6);
  const frame = turnedFrame(sel.frame, middle, (2 * Math.PI * range.from) / lead, range.from);
  const start = localToModel(frame, middle);
  const end = [0, 1, 2].map((k) => start[k]! + frame.normal[k]! * length) as unknown as V3;
  const named: EvalContext = {
    ...ctx,
    kernel: async (op, inputs) => {
      const r = await ctx.kernel(op, inputs);
      const name = (o: string): string => o.replace(/^(.*lat:.*)\/[^/]*$/, '$1').replace(/cap:start$/, 'cap:bottom').replace(/cap:end$/, 'cap:top');
      return op.op === 'sweep' ? { ...r, faces: r.faces.map((x) => (x.origin === undefined ? x : { ...x, origin: name(x.origin) })) } : r;
    },
  };
  const turned = sel.regions.map((r) => ({ ...r, holes: r.holes.filter((h) => !straight(h)) }));
  let solid = await sweepRegions(f.id, turned, named, (region): KernelOp => ({
    op: 'sweep', frame, region, path: { kind: 'chain', start, segments: [{ kind: 'line', label: 'along', to: end }] }, orientation: 'fixed', corner: 'mitre', twist: (2 * Math.PI * length) / lead,
  }));
  for (const outer of sel.regions.flatMap((r) => r.holes.filter(straight))) {
    const bore = await sweepRegions(f.id, [{ outer, holes: [] }], ctx, (region): KernelOp => ({ op: 'extrude', frame: sel.frame, region, from: range.from, to: range.to }));
    solid = await booleanStep(ctx, f.id, 'cut', solid, bore);
  }
  return solid;
}
