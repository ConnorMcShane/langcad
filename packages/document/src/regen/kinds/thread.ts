// Thread (P7-03). A thread on a cylindrical face (external: a rod) or on a hole (internal: a bore). Two representations:
// - drawn: the body does not change; the thread is a helix line on the cylinder (thread-drawing.ts), shown in the viewport
//   and left out of STL, 3MF and STEP.
// - real: the groove of the kernel's thread op is cut from the body, so the faces are cut and named by ADR-012.
// The thread starts at the end of the cylinder nearest the body's low end along its axis (a face), or at the hole's entry
// (a hole), and runs `length` along the axis. A face has no known end, so "full" is for a hole only.
import type { HoleFeature, ThreadFeature, TopoRef } from '../../schema/types';
import type { PlaneFrame, V3 } from '../../contracts/kernel';
import { LENGTH } from '../../expr';
import { booleanStep, fail, outputOf, refuseUnsewn, resolveAll, scalar, solidOf, type EvalContext, type Outcome, type Solid } from '../features';
import { trackedForRef } from '../axis';
import { axisExtent, holeGeometryOf } from '../holes';
import { bodyMissing } from '../body-missing';
import { yDirOf } from '../frames';
import { threadHelixPoints, type ThreadDrawing } from '../thread-drawing';
import { FIT_TOLERANCE_MM, fittingDiameter, isoMetricThread, minorDiameter, sizesFitting } from '../../data/iso-metric-threads';
import type { BodyState } from '../types';

const fmt = (mm: number): string => (Math.round(mm * 1000) / 1000).toString();

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A unit vector along the axis, its first clear component positive, so the same face gives the same direction. */
function canonical(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  if (!(l > 0)) throw fail('THREAD_SUBJECT', 'the thread has no axis');
  const u: V3 = [v[0] / l, v[1] / l, v[2] / l];
  const first = u.find((c) => Math.abs(c) > 1e-9) ?? 1;
  return first < 0 ? [-u[0], -u[1], -u[2]] : u;
}

/** The cylinder a face is: its radius, a point on its axis, and its axis. Refused in words when the face is not one. */
function cylinderOf(face: TopoRef, owner: string, ctx: EvalContext): { radius: number; location: V3; axis: V3 } {
  if (!ctx.upstream(face.featureId)) {
    throw fail('FACE_LOST', `${owner}: the face it is cut on is not in the model any more. Pick it again.`);
  }
  const lost = `${owner}: the face it is cut on is not in the model any more. Pick it again.`;
  const tracked = trackedForRef(face, ctx);
  if (!tracked) throw fail('FACE_LOST', lost);
  const [index] = resolveAll([face], tracked, ctx.resolve);
  const item = tracked.items.find((i) => i.kind === 'face' && i.index === index);
  if (!item) throw fail('FACE_LOST', lost);
  const fp = item.fingerprint;
  if (fp.geom !== 'cylinder' || fp.radius === undefined || !fp.location || !fp.axis) {
    throw fail('THREAD_NOT_CYLINDER', `${owner}: the face is not a cylinder. Pick a round face of the rod, or a hole.`);
  }
  return {
    radius: fp.radius,
    location: [fp.location[0]!, fp.location[1]!, fp.location[2]!],
    axis: [fp.axis[0]!, fp.axis[1]!, fp.axis[2]!],
  };
}

export async function evalThread(f: ThreadFeature, ctx: EvalContext): Promise<Outcome> {
  const owner = `thread "${f.name}"`;
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `${owner}: the body to thread is not available`);
  // A mesh that does not close cannot be cut: the thread is refused in words, as a join or cut is.
  const target = refuseUnsewn(found, `The thread of "${f.name}"`);

  const size = isoMetricThread(f.size);
  if (!size) throw fail('THREAD_SIZE', `${owner}: ${f.size.trim()} is not an ISO metric size in the table. Pick a size from the list.`);
  const pitch = scalar(f.pitch, LENGTH, ctx.values);
  if (Math.abs(pitch - size.pitch) > 1e-9) {
    throw fail('THREAD_PITCH', `${owner}: ${size.designation} has a pitch of ${fmt(size.pitch)} mm. Use that pitch.`);
  }
  const clearance = scalar(f.clearance, LENGTH, ctx.values);
  if (clearance < 0) throw fail('THREAD_CLEARANCE', `${owner}: the clearance cannot be negative.`);

  // The cylinder: its diameter, the thread's axis, and where the thread starts.
  let diameter: number;
  let origin: V3;
  let axis: V3;
  let depth: number;
  const s = f.subject;
  if (s.kind === 'face') {
    if (f.threadType !== 'external') {
      throw fail('THREAD_KIND', `${owner}: a thread on a cylindrical face is external (a rod). A bore is threaded from its hole: pick the hole.`);
    }
    if (f.length.kind === 'full') {
      throw fail('THREAD_FULL', `${owner}: "full" is for a hole. Give the rod's thread a length.`);
    }
    const cyl = cylinderOf(s.face, owner, ctx);
    diameter = 2 * cyl.radius;
    axis = canonical(cyl.axis);
    // The thread starts at the body's low end along the axis, and runs up it.
    const b = target.bounds;
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) {
      const t = dot([x, y, z], axis);
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
    }
    const along = dot(cyl.location, axis);
    origin = [cyl.location[0] + axis[0] * (lo - along), cyl.location[1] + axis[1] * (lo - along), cyl.location[2] + axis[2] * (lo - along)];
    depth = hi - lo;
  } else {
    if (f.threadType !== 'internal') throw fail('THREAD_KIND', `${owner}: a thread in a hole is internal. Make it internal, or pick a rod.`);
    const hole = ctx.doc.features.find((x) => x.id === s.featureId && x.kind === 'hole') as HoleFeature | undefined;
    if (!hole) throw fail('THREAD_SUBJECT', `${owner}: its hole is not in the model any more. Pick the hole again.`);
    if (hole.target !== f.target) throw fail('THREAD_TARGET', `${owner}: the hole is in ${hole.target}, not in ${f.target}. Thread the body the hole is in.`);
    const geom = holeGeometryOf(hole, ctx);
    const point = geom.points.find((p) => p.key === s.point);
    if (!point) throw fail('THREAD_SUBJECT', `${owner}: its hole has no centre ${s.point}. Pick the hole again.`);
    const frame: PlaneFrame = geom.frame;
    const ext = axisExtent(frame, target.bounds, geom.flip, geom.onFace);
    axis = [ext.sign * frame.normal[0], ext.sign * frame.normal[1], ext.sign * frame.normal[2]];
    const y = yDirOf(frame);
    origin = [
      frame.origin[0] + point.x * frame.xDir[0] + point.y * y[0],
      frame.origin[1] + point.x * frame.xDir[1] + point.y * y[1],
      frame.origin[2] + point.x * frame.xDir[2] + point.y * y[2],
    ];
    diameter = geom.diameter;
    depth = geom.depth.kind === 'through' ? ext.ahead : geom.depth.depth;
  }

  const length = f.length.kind === 'full' ? depth : scalar(f.length.value, LENGTH, ctx.values);
  if (!(length >= pitch)) throw fail('THREAD_LENGTH', `${owner}: the thread is ${fmt(length)} mm long, shorter than one pitch (${fmt(pitch)} mm). Make it longer.`);

  // The diameter must fit the size: a rod is the nominal diameter; a bore is the minor diameter plus the clearance.
  const kind = f.threadType;
  const want = fittingDiameter(size, kind, clearance);
  if (Math.abs(diameter - want) > FIT_TOLERANCE_MM) {
    const word = kind === 'external' ? 'rod' : 'hole';
    const detail = kind === 'internal' ? ` (the minor diameter ${fmt(minorDiameter(size.nominal, size.pitch))} mm plus ${fmt(clearance)} mm clearance)` : '';
    const fits = sizesFitting(diameter, kind, clearance);
    const alt = fits.length > 0
      ? ` Take ${fits[0]!.designation} for this ${word}: it needs ${fmt(fittingDiameter(fits[0]!, kind, clearance))} mm.`
      : ` No ISO metric size in the table fits a ${fmt(diameter)} mm ${word}.`;
    throw fail('THREAD_DOES_NOT_FIT', `${owner}: the ${word} is ${fmt(diameter)} mm across, but ${size.designation} needs ${fmt(want)} mm${detail}.${alt}`);
  }

  const targetState: BodyState = target;
  if (f.representation === 'drawn') {
    const drawing: ThreadDrawing = {
      origin,
      axis,
      radius: diameter / 2,
      pitch,
      length,
      hand: f.hand,
      points: threadHelixPoints(origin, axis, diameter / 2, pitch, length, f.hand),
    };
    return { state: { state: 'ok' }, out: { ...outputOf([targetState]), thread: drawing } };
  }

  // Real: the kernel's groove (nominal diameter, clearance, the same placement), cut from the body.
  const r = await ctx.kernel({ op: 'thread', kind, diameter: size.nominal, pitch, length, hand: f.hand, clearance, origin, axis }, []);
  const groove = solidOf(f.id, r, []);
  const cut: Solid = await booleanStep(ctx, f.id, 'cut', targetState, groove);
  const body: BodyState = {
    bodyId: f.target,
    token: cut.token,
    sessionId: ctx.sessionId,
    tracked: cut.tracked,
    bounds: cut.bounds,
    solids: cut.solids,
    volume: cut.volume,
  };
  return { state: { state: 'ok' }, out: outputOf([body]) };
}
