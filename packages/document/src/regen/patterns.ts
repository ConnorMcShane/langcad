// Linear and circular patterns of features and of whole bodies.
//
// A pattern's instances are the pattern's own work: instance 1 is the original, already in the body, and instances 2..N
// are made here. A feature instance is its sketch frame moved by the instance's transform (this file never moves a
// solid), then cut or joined the way the feature cuts or joins. A body instance is the input body moved by the kernel's
// transform operation and joined to the result so far.
//
// Every face an instance makes is named with its tag ("#2", ... for a pattern; "#m" for a mirror image), so a fillet on
// instance 3 keeps its edge when the count changes. An instance that does not touch the body, or that the kernel cannot
// build, is refused by a `where` label that names it ("instance 3 of 4", "the mirror image").

import { isKernelFailure, type KernelOp, type PlaneFrame, type ProfileRegion, type ProfileCurve, type V3, type HistoryMapping, type OutSubshape, type ShapeToken } from '../contracts/kernel';
import { ANGLE, DIMENSIONLESS, LENGTH } from '../expr';
import { resolveAll, type EvalContext, type Outcome, FeatureFailure, fail, scalar, outputOf, selectProfiles, extrudeRange } from './features';
import { cutHoleSet, holeGeometryOf, type HoleGeometry, type HoleSetInput } from './holes';
import { batchHoleCut } from './batch-holes';
import { matrix12, moveFrame, rangeAfter, rotation, translation, unit, type Transform } from './transforms';
import { trackShape, type TrackedShape, type TrackedSubshape } from '../provenance/provenance';
import type { AxisRef, ExtrudeFeature, PatternFeature, TopoRef, TopoType } from '../schema/types';
import type { BodyState } from './types';

/** The most instances one pattern may make. A larger count is a mistake, and the kernel time would be unbounded. */
export const MAX_PATTERN_COUNT = 500;
const FULL_TURN = 2 * Math.PI;

/** A feature the pattern or mirror repeats. */
export type Seed = { readonly kind: 'hole'; readonly name: string; readonly geometry: HoleGeometry } | { readonly kind: 'extrude'; readonly name: string; readonly feature: ExtrudeFeature };

/** A solid made by one seed, moved to an instance and not yet joined to anything. */
export interface Tool {
  readonly token: ShapeToken;
  readonly tracked: TrackedShape;
  readonly bounds: BodyState['bounds'];
}

export interface Axis {
  readonly point: V3;
  readonly dir: V3;
}

export async function evalPattern(f: PatternFeature, ctx: EvalContext): Promise<Outcome> {
  if (f.spec.type === 'mirror') throw fail('MIRROR_DISPATCH', `pattern "${f.name}" is a mirror, and is evaluated as one`);
  if (f.target === undefined) throw fail('NO_TARGET', `pattern "${f.name}" needs a body to repeat into`);
  const input = ctx.bodyFor(f.target);
  if (!input) throw fail('NO_TARGET_BODY', `pattern "${f.name}" has no body to repeat: body ${f.target} is not available`);

  const count = countOf(f, ctx);
  const axis = axisFor(f, input, ctx);
  const transforms = transformsFor(f, axis, count, ctx);
  const seeds = seedsOf(f, ctx);

  // Holes only: one body boolean for every instance, if every part of it is clean. Otherwise, one hole at a time below,
  // which names the instance that misses or fails.
  if (seeds.length > 0 && seeds.every((seed) => seed.kind === 'hole')) {
    const sets: HoleSetInput[] = [];
    for (let i = 1; i < count; i++) {
      for (const seed of seeds) sets.push(holeSetFor(f, seed, input, transforms[i]!, `#${i + 1}`, `instance ${i + 1} of ${count}`));
    }
    const batched = await batchHoleCut(input, sets, f.id, ctx);
    if (batched) return { state: { state: 'ok' }, out: outputOf([batched]) };
  }

  let acc: BodyState = input;
  for (let i = 1; i < count; i++) {
    const number = i + 1;
    const tr = transforms[i]!;
    const where = `instance ${number} of ${count}`;
    try {
      if (seeds.length === 0) {
        acc = await bodyInstance(f, input, acc, tr, `#${number}`, where, ctx);
      } else {
        for (const seed of seeds) acc = await seedInstance(f, seed, acc, tr, `#${number}`, where, ctx);
      }
    } catch (err) {
      throw instanceFailure(f, where, err);
    }
  }
  return { state: { state: 'ok' }, out: outputOf([acc]) };
}

function countOf(f: PatternFeature, ctx: EvalContext): number {
  if (f.spec.type === 'mirror') throw fail('MIRROR_DISPATCH', `pattern "${f.name}" is a mirror`);
  const n = scalar(f.spec.count, DIMENSIONLESS, ctx.values);
  if (!Number.isInteger(n) || n < 2 || n > MAX_PATTERN_COUNT) {
    throw fail('PATTERN_COUNT', `pattern "${f.name}": the count must be a whole number from 2 to ${MAX_PATTERN_COUNT}, got ${n}`);
  }
  return n;
}

/** The pattern's axis, from its origin axis, edge or cylindrical face, in the target body as it is before the pattern. */
function axisFor(f: PatternFeature, input: BodyState, ctx: EvalContext): Axis {
  const spec = f.spec;
  if (spec.type === 'mirror') throw fail('MIRROR_DISPATCH', `pattern "${f.name}" is a mirror`);
  return axisOf(f, spec.axis, input, ctx);
}

export function axisOf(f: PatternFeature, ref: AxisRef | { readonly kind: 'referenceAxis'; readonly featureId: string }, input: BodyState, ctx: EvalContext): Axis {
  if (ref.kind === 'referenceAxis') {
    throw fail('AXIS_UNSUPPORTED', `pattern "${f.name}" uses a reference axis, and this build has no reference axis feature yet. Use an origin axis, an edge or a cylindrical face.`);
  }
  if (ref.kind === 'originAxis') {
    const dir: V3 = ref.axis === 'X' ? [1, 0, 0] : ref.axis === 'Y' ? [0, 1, 0] : [0, 0, 1];
    return { point: [0, 0, 0], dir };
  }
  if (ref.kind === 'edge') {
    const item = trackedOf(f, ref.edge, input.tracked, 'edge', ctx);
    const fp = item.fingerprint;
    if (fp.geom === 'line') {
      if (!fp.axis) throw fail('AXIS_UNKNOWN', `pattern "${f.name}": the edge's direction is not known. Rebuild the model, then pick the edge again.`);
      // The midpoint of a straight edge lies on its line.
      return { point: [...fp.centroid] as V3, dir: normalised(f, fp.axis) };
    }
    if (fp.geom === 'circle' && fp.axis && fp.location) {
      return { point: [...fp.location] as V3, dir: normalised(f, fp.axis) };
    }
    throw fail('AXIS_NOT_STRAIGHT', `pattern "${f.name}": the edge is neither a straight line nor a circle, so it gives no axis`);
  }
  const item = trackedOf(f, ref.face, input.tracked, 'face', ctx);
  const fp = item.fingerprint;
  if ((fp.geom === 'cylinder' || fp.geom === 'cone') && fp.axis && fp.location) {
    return { point: [...fp.location] as V3, dir: normalised(f, fp.axis) };
  }
  throw fail('AXIS_NOT_CYLINDRICAL', `pattern "${f.name}": the face is not a cylinder or cone, so it gives no axis`);
}

function normalised(f: PatternFeature, v: readonly number[]): V3 {
  const u = unit([v[0]!, v[1]!, v[2]!]);
  if (!u) throw fail('AXIS_DEGENERATE', `pattern "${f.name}": the axis has no direction`);
  return u;
}

/** The tracked sub-shape a reference names. A reference that is lost or ambiguous is reported as the feature's problem. */
function trackedOf(f: PatternFeature, ref: TopoRef, tracked: TrackedShape, kind: TopoType, ctx: EvalContext): TrackedSubshape {
  const [index] = resolveAll([ref], tracked, ctx.resolve);
  const item = tracked.items.find((i) => i.kind === kind && i.index === index);
  if (!item) throw fail('AXIS_LOST', `pattern "${f.name}": the ${kind} for its axis is not in the body any more`);
  return item;
}

/** One transform per instance number (index 0 is the identity, the original). */
function transformsFor(f: PatternFeature, axis: Axis, count: number, ctx: EvalContext): Transform[] {
  const spec = f.spec;
  const out: Transform[] = [{ m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }];
  if (spec.type === 'linear') {
    const spacing = scalar(spec.spacing, LENGTH, ctx.values);
    if (spacing === 0) throw fail('PATTERN_SPACING', `pattern "${f.name}": the spacing must not be zero`);
    for (let i = 1; i < count; i++) {
      const d = i * spacing;
      out.push(translation([axis.dir[0] * d, axis.dir[1] * d, axis.dir[2] * d]));
    }
    return out;
  }
  if (spec.type === 'circular') {
    const angle = scalar(spec.angle, ANGLE, ctx.values);
    if (angle === 0 || !Number.isFinite(angle)) throw fail('PATTERN_ANGLE', `pattern "${f.name}": the angle must not be zero`);
    // A full turn puts `count` instances around the circle, the last one a step short of the first. Any other angle
    // runs from the original to the last instance, so `count` instances need count - 1 steps.
    const full = Math.abs(Math.abs(angle) - FULL_TURN) < 1e-9;
    const step = full ? angle / count : angle / (count - 1);
    for (let i = 1; i < count; i++) out.push(rotation(axis.point, axis.dir, i * step));
    return out;
  }
  throw fail('PATTERN_KIND', `pattern "${f.name}" has an unknown kind of repeat`);
}

/**
 * The features to repeat, in document order. Suppressed features are not repeated. A new-body extrude is refused for a
 * pattern; a mirror may take one, as a separate body or joined.
 */
export function seedsOf(f: PatternFeature, ctx: EvalContext, allowNewBody = false): Seed[] {
  const out: Seed[] = [];
  for (const id of f.seedFeatureIds) {
    const s = ctx.features.get(id);
    if (!s) throw fail('PATTERN_SEED_MISSING', `pattern "${f.name}" repeats ${id}, which is not in the document`);
    if (s.suppressed) continue;
    if (s.kind === 'hole') {
      out.push({ kind: 'hole', name: s.name, geometry: holeGeometryOf(s, ctx) });
    } else if (s.kind === 'extrude') {
      if (s.operation === 'newBody' && !allowNewBody) {
        throw fail('PATTERN_NEW_BODY', `pattern "${f.name}" cannot repeat ${s.name}: it makes a new body. Make it join or cut the body, then repeat it.`);
      }
      out.push({ kind: 'extrude', name: s.name, feature: s });
    } else {
      throw fail('PATTERN_SEED_UNSUPPORTED', `pattern "${f.name}" cannot repeat ${s.name}: only holes and extrudes can be repeated in this build`);
    }
  }
  return out;
}

/** Labels the instance's faces: caps get the tag, so no two instances share a name. */
function tagCaps(faces: readonly OutSubshape[], tag: string): OutSubshape[] {
  return faces.map((face) => {
    if (face.origin === undefined) return { ...face, origin: `unlabeled:${face.index}${tag}` };
    if (face.origin.startsWith('cap:')) return { ...face, origin: `${face.origin}${tag}` };
    return face;
  });
}

function tagProfile(region: ProfileRegion, tag: string): ProfileRegion {
  const relabel = (c: ProfileCurve): ProfileCurve => ({ ...c, label: `${c.label}${tag}` });
  return { outer: region.outer.map(relabel), holes: region.holes.map((h) => h.map(relabel)) };
}

/** Whether an operation changed the body, judged from its history: a face of either input was split, merged or made. */
export function touches(history: readonly HistoryMapping[]): boolean {
  return history.some((m) => m.from.kind === 'face' && (m.from.input === 0 || m.from.input === 1) && (m.relation === 'generated' || m.relation === 'modified') && m.to.length > 0);
}

/** Tracked shape with every key and alias prefixed, and every creator set to `creator`. */
export function renamed(shape: TrackedShape, prefix: string, creator: string): TrackedShape {
  return {
    items: shape.items.map((i) => ({ ...i, key: `${prefix}${i.key}`, createdBy: creator })),
    aliases: new Map([...shape.aliases].map(([k, v]) => [`${prefix}${k}`, v] as const)),
  };
}

/** A body instance: the input body moved by the transform, joined to the body so far. */
export async function bodyInstance(f: PatternFeature, input: BodyState, acc: BodyState, tr: Transform, tag: string, where: string, ctx: EvalContext): Promise<BodyState> {
  const moved = await ctx.kernel({ op: 'transform', matrix: matrix12(tr) }, [input.token]);
  // The copy's faces start as the input's faces, so they get their own prefix before they meet the body.
  const inst = renamed(trackShape(f.id, moved, [input.tracked]), `${f.id}${tag}/`, f.id);
  const joined = await ctx.kernel({ op: 'boolean', kind: 'fuse' }, [acc.token, moved.shape]);
  if (!touches(joined.history)) throw missing(f, where, 'the body copy does not touch the body');
  return {
    bodyId: input.bodyId,
    token: joined.shape,
    sessionId: ctx.sessionId,
    tracked: trackShape(f.id, joined, [acc.tracked, inst]),
    bounds: joined.bounds,
  };
}

/** One seed instance, joined: the seed's sweep or hole moved by the transform, then cut or joined as the seed does. */
export async function seedInstance(f: PatternFeature, seed: Seed, acc: BodyState, tr: Transform, tag: string, where: string, ctx: EvalContext): Promise<BodyState> {
  if (seed.kind === 'hole') return cutHoleSet(holeSetFor(f, seed, acc, tr, tag, where), ctx);
  return extrudeInstance(f, seed.feature, acc, tr, tag, where, ctx);
}

/** The hole set of one instance of a hole seed: its frame and points moved by `tr`, its keys tagged, cut from `target`. */
export function holeSetFor(f: PatternFeature, seed: Seed & { readonly kind: 'hole' }, target: BodyState, tr: Transform, tag: string, where: string): HoleSetInput {
  const g = seed.geometry;
  return {
    creatorId: f.id,
    name: seed.name,
    target,
    frame: moveFrame(g.frame, tr),
    points: g.points.map((p) => ({ ...p, key: `${p.key}${tag}` })),
    diameter: g.diameter,
    depth: g.depth,
    ...(g.head ? { head: g.head } : {}),
    flip: g.flip,
    where: () => where,
  };
}

/**
 * The solid one extrude makes, moved by `tr`: its regions are swept as the seed sweeps them, and fused together. Its
 * faces carry `tag`. The solid is not joined to anything.
 */
export async function extrudeTool(f: PatternFeature, seed: ExtrudeFeature, tr: Transform, tag: string, bounds: BodyState['bounds'], ctx: EvalContext): Promise<Tool> {
  const sel = selectProfiles(seed.profiles, ctx);
  const seedRange = extrudeRange(seed, ctx.values, sel.frame, bounds);
  const range = rangeAfter(tr, seedRange.from, seedRange.to);
  const frame: PlaneFrame = moveFrame(sel.frame, tr);

  let tool: Tool | undefined;
  for (const region of sel.regions) {
    const op: KernelOp = { op: 'extrude', frame, region: tagProfile(region, tag), from: range.from, to: range.to };
    const swept = await ctx.kernel(op, []);
    const tracked = trackShape(f.id, { ...swept, faces: tagCaps(swept.faces, tag) }, []);
    if (tool === undefined) {
      tool = { token: swept.shape, tracked, bounds: swept.bounds };
    } else {
      const fused = await ctx.kernel({ op: 'boolean', kind: 'fuse' }, [tool.token, swept.shape]);
      tool = { token: fused.shape, tracked: trackShape(f.id, fused, [tool.tracked, tracked]), bounds: fused.bounds };
    }
  }
  if (tool === undefined) throw fail('NO_PROFILE', `pattern "${f.name}": ${seed.name} has no region to repeat`);
  return tool;
}

async function extrudeInstance(f: PatternFeature, seed: ExtrudeFeature, acc: BodyState, tr: Transform, tag: string, where: string, ctx: EvalContext): Promise<BodyState> {
  const tool = await extrudeTool(f, seed, tr, tag, acc.bounds, ctx);
  const kind = seed.operation === 'cut' ? 'cut' : seed.operation === 'intersect' ? 'intersect' : 'fuse';
  const combined = await ctx.kernel({ op: 'boolean', kind }, [acc.token, tool.token]);
  if (!touches(combined.history)) throw missing(f, where, `${seed.name} does not touch the body`);
  return {
    bodyId: acc.bodyId,
    token: combined.shape,
    sessionId: ctx.sessionId,
    tracked: trackShape(f.id, combined, [acc.tracked, tool.tracked]),
    bounds: combined.bounds,
  };
}

function missing(f: PatternFeature, where: string, what: string): FeatureFailure {
  return new FeatureFailure({
    state: 'error',
    code: 'PATTERN_INSTANCE_MISSES',
    message: `pattern "${f.name}": ${where} does not touch the body (${what}). Change the count or the spacing, or remove the instance.`,
    likelyCause: 'The repeat moves the feature past the edge of the body, or outside its material.',
  });
}

/** A kernel failure of one instance, named by where it is. Other failures keep their meaning. */
export function instanceFailure(f: PatternFeature, where: string, err: unknown): unknown {
  if (err instanceof FeatureFailure) return err;
  if (!isKernelFailure(err)) return err;
  const cause = (err as { likelyCause?: unknown }).likelyCause;
  return new FeatureFailure({
    state: 'error',
    code: 'KERNEL_FAILED',
    kernelCode: err.code,
    message: `pattern "${f.name}": ${where} could not be built: ${err.message}`,
    likelyCause:
      'The instance overlaps another feature, runs past an edge, or is at a tangent to a face. Reduce the count, change the spacing, or move the feature.' +
      (typeof cause === 'string' ? ` The kernel says: ${cause}` : ''),
  });
}
