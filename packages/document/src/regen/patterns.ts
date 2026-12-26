// Linear and circular patterns of features and of whole bodies.
//
// A pattern's instances are the pattern's own work: instance 1 is the original, already in the body, and instances 2..N
// are made here. A hole or extrude instance is its sketch frame moved by the instance's transform. The solid of any other
// feature (a loft, a sweep, a revolve, a twisted extrude) is made once, and the kernel moves it. Each is then cut or
// joined the way the feature cuts or joins. A body instance is the input body moved by the kernel's
// transform operation and joined to the result so far.
//
// Every face an instance makes is named with its tag ("#2", ... for a pattern; "#m" for a mirror image), so a fillet on
// instance 3 keeps its edge when the count changes. An instance that does not touch the body, or that the kernel cannot
// build, is refused by a `where` label that names it ("instance 3 of 4", "the mirror image").

import { ANGLE, type BodyOperation, DIMENSIONLESS, type ExtrudeFeature, LENGTH, type LoftFeature, type PatternFeature, type PlaneFrame, type RevolveFeature, type SweepFeature } from '@cad/language';
import { isKernelFailure, type KernelOp, type ProfileRegion, type ProfileCurve, type OutSubshape, type ShapeToken } from '../contracts/kernel';
import { type EvalContext, type Outcome, FeatureFailure, fail, scalar, outputOf, refuseUnsewn } from './step-context';
import { plainReason } from './kernel-words';
import { selectProfiles } from './selected-profiles';
import { extrudeRange, revolveSolid } from './extrude-revolve';
import type { Solid } from './solids';
import { loftSolid } from './kinds/loft';
import { sweepSolid } from './kinds/sweep';
import { twistedRegions } from './kinds/twist';
import { bodyMissing } from './body-missing';
import { cutHoleSet, holeGeometryOf, type HoleGeometry, type HoleSetInput } from './holes';
import { batchHoleCut } from './batch-holes';
import { touches } from './touches';
import { matrix12, moveFrame, rangeAfter, rotation, translation, type Transform } from './transforms';
import { trackShape, type TrackedShape } from '../provenance/provenance';
import type { BodyState } from './types';

/** The most instances one pattern may make. A larger count is a mistake, and the kernel time would be unbounded. */
export const MAX_PATTERN_COUNT = 500;
const FULL_TURN = 2 * Math.PI;

/** A feature the pattern or mirror repeats. */
export type Seed =
  | { readonly kind: 'hole'; readonly name: string; readonly geometry: HoleGeometry }
  | { readonly kind: 'extrude'; readonly name: string; readonly feature: ExtrudeFeature }
  | { readonly kind: 'solid'; readonly name: string; readonly operation: BodyOperation; readonly make: () => Promise<Solid> };

/** A solid made by one seed, moved to an instance and not yet joined to anything. */
export interface Tool {
  readonly token: ShapeToken;
  readonly tracked: TrackedShape;
  readonly bounds: BodyState['bounds'];
  readonly solids?: number;
  readonly volume?: number;
}

import { axisFromRef, type Axis } from './axis';

export async function evalPattern(f: PatternFeature, ctx: EvalContext): Promise<Outcome> {
  if (f.spec.type === 'mirror') throw fail('MIRROR_DISPATCH', `pattern "${f.name}" is a mirror, and is evaluated as one`);
  if (f.target === undefined) throw fail('NO_TARGET', `pattern "${f.name}" needs a body to repeat into`);
  const input = ctx.bodyFor(f.target);
  if (!input) throw bodyMissing(ctx, f.id, f.target, `pattern "${f.name}" has no body to repeat: body ${f.target} is not available`);
  refuseUnsewn(input, `The pattern "${f.name}"`);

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
  return axisFromRef(spec.axis, `pattern "${f.name}"`, input.tracked, ctx);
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
    } else if (s.kind === 'extrude' || s.kind === 'revolve' || s.kind === 'loft' || (s.kind === 'sweep' && s.path.kind !== 'edges')) {
      if (s.operation === 'newBody' && !allowNewBody) {
        throw fail('PATTERN_NEW_BODY', `pattern "${f.name}" cannot repeat ${s.name}: it makes a new body. Make it join or cut the body, then repeat it.`);
      }
      if (s.kind === 'extrude' && !s.twist) out.push({ kind: 'extrude', name: s.name, feature: s });
      else out.push({ kind: 'solid', name: s.name, operation: s.operation, make: once(() => solidOfSeed(f, s, ctx)) });
    } else {
      throw fail('PATTERN_SEED_UNSUPPORTED', `pattern "${f.name}" cannot repeat ${s.name}: only a hole, an extrude, a revolve, a loft, or a sweep along a drawn path can be repeated. To repeat anything else, repeat the whole body.`);
    }
  }
  return out;
}

/** The same solid for every instance: it is made when the first one asks for it. */
function once(make: () => Promise<Solid>): () => Promise<Solid> {
  let made: Promise<Solid> | undefined;
  return () => (made ??= make());
}

/** The solid of a seed where it stands, as its own step made it, before that step combined it with the body. */
async function solidOfSeed(f: PatternFeature, s: ExtrudeFeature | RevolveFeature | LoftFeature | SweepFeature, ctx: EvalContext): Promise<Solid> {
  if (s.kind === 'revolve') return revolveSolid(s, ctx);
  if (s.kind === 'loft') return loftSolid(s, ctx);
  if (s.kind === 'sweep') return sweepSolid(s, ctx);
  const sel = selectProfiles(s.profiles, ctx);
  if (s.extent.kind === 'toFace' || s.extent.kind === 'toPlane') throw noFixedLength(f, s.name);
  return twistedRegions(s, s.twist!, sel, extrudeRange(s, ctx.values, sel.frame, f.target === undefined ? undefined : ctx.bodyFor(f.target)?.bounds), ctx);
}

function noFixedLength(f: PatternFeature, seed: string): FeatureFailure {
  return fail('PATTERN_SEED_EXTENT', `pattern "${f.name}" cannot repeat ${seed}: an extrude up to a face or a plane has no fixed length to copy to each instance. Repeat an extrude with a length, or make the copies by hand.`);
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

export { touches } from './touches';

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
    bounds: joined.bounds, solids: joined.solids, volume: joined.volume,
  };
}

/** One seed instance, joined: the seed's sweep or hole moved by the transform, then cut or joined as the seed does. */
export async function seedInstance(f: PatternFeature, seed: Seed, acc: BodyState, tr: Transform, tag: string, where: string, ctx: EvalContext): Promise<BodyState> {
  if (seed.kind === 'hole') return cutHoleSet(holeSetFor(f, seed, acc, tr, tag, where), ctx);
  const tool = await toolOf(f, seed, tr, tag, acc.bounds, ctx);
  return combineInstance(f, seed.name, seed.kind === 'solid' ? seed.operation : seed.feature.operation, tool, acc, where, ctx);
}

/** The solid of one instance, moved to its place and not yet joined to anything. */
export async function toolOf(f: PatternFeature, seed: Exclude<Seed, { readonly kind: 'hole' }>, tr: Transform, tag: string, bounds: BodyState['bounds'], ctx: EvalContext): Promise<Tool> {
  if (seed.kind === 'extrude') return extrudeTool(f, seed.feature, tr, tag, bounds, ctx);
  const made = await seed.make();
  const moved = await ctx.kernel({ op: 'transform', matrix: matrix12(tr) }, [made.token]);
  return { token: moved.shape, tracked: renamed(trackShape(f.id, moved, [made.tracked]), `${f.id}${tag}/`, f.id), bounds: moved.bounds, solids: moved.solids, volume: moved.volume };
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
    onFace: g.onFace,
    where: () => where,
  };
}

/**
 * The solid one extrude makes, moved by `tr`: its regions are swept as the seed sweeps them, and fused together. Its
 * faces carry `tag`. The solid is not joined to anything.
 */
export async function extrudeTool(f: PatternFeature, seed: ExtrudeFeature, tr: Transform, tag: string, bounds: BodyState['bounds'], ctx: EvalContext): Promise<Tool> {
  const sel = selectProfiles(seed.profiles, ctx);
  if (seed.extent.kind === 'toFace' || seed.extent.kind === 'toPlane') throw noFixedLength(f, seed.name);
  const seedRange = extrudeRange(seed, ctx.values, sel.frame, bounds);
  const range = rangeAfter(tr, seedRange.from, seedRange.to);
  const frame: PlaneFrame = moveFrame(sel.frame, tr);

  let tool: Tool | undefined;
  for (const region of sel.regions) {
    const op: KernelOp = { op: 'extrude', frame, region: tagProfile(region, tag), from: range.from, to: range.to };
    const swept = await ctx.kernel(op, []);
    const tracked = trackShape(f.id, { ...swept, faces: tagCaps(swept.faces, tag) }, []);
    if (tool === undefined) {
      tool = { token: swept.shape, tracked, bounds: swept.bounds, solids: swept.solids, volume: swept.volume };
    } else {
      const fused = await ctx.kernel({ op: 'boolean', kind: 'fuse' }, [tool.token, swept.shape]);
      tool = { token: fused.shape, tracked: trackShape(f.id, fused, [tool.tracked, tracked]), bounds: fused.bounds, solids: fused.solids, volume: fused.volume };
    }
  }
  if (tool === undefined) throw fail('NO_PROFILE', `pattern "${f.name}": ${seed.name} has no region to repeat`);
  return tool;
}

async function combineInstance(f: PatternFeature, name: string, operation: BodyOperation, tool: Tool, acc: BodyState, where: string, ctx: EvalContext): Promise<BodyState> {
  const kind = operation === 'cut' ? 'cut' : operation === 'intersect' ? 'intersect' : 'fuse';
  const combined = await ctx.kernel({ op: 'boolean', kind }, [acc.token, tool.token]);
  if (!touches(combined.history)) throw missing(f, where, `${name} does not touch the body`);
  return {
    bodyId: acc.bodyId,
    token: combined.shape,
    sessionId: ctx.sessionId,
    tracked: trackShape(f.id, combined, [acc.tracked, tool.tracked]),
    bounds: combined.bounds, solids: combined.solids, volume: combined.volume,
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
    message: `pattern "${f.name}": ${where} could not be built: ${plainReason((err as { reason?: unknown }).reason)}`,
    likelyCause:
      'The instance overlaps another feature, runs past an edge, or is at a tangent to a face. Reduce the count, change the spacing, or move the feature.' +
      (typeof cause === 'string' ? ` ${cause}` : ''),
  });
}
