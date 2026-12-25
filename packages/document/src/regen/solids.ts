// A new solid, and what becomes of it: a body of its own, or joined to, cut from or shared with another.

import { type BodyOperation, type BooleanFeature, type Id, type PlaneFrame, type V3, yDirOf } from '@cad/language';
import { type BooleanKind, type Bounds, isKernelFailure, type KernelOp, type KernelResult, type ProfileRegion, type ShapeToken } from '../contracts/kernel';
import { type TrackedShape, trackShape } from '../provenance/provenance';
import { contactOf, touches } from './touches';
import { bodyMissing } from './body-missing';
import { type EvalContext, fail, type FeatureOutput, type Outcome, outputOf, refuseUnsewn } from './step-context';

// ---------- creation: extrude and revolve ----------

/** A solid during a feature: its token, its provenance, and its bounds. */
export interface Solid {
  readonly token: ShapeToken;
  readonly tracked: TrackedShape;
  readonly bounds: Bounds;
  /** Solids in the result and its volume (mm^3), when the kernel reported them. */
  readonly solids?: number;
  readonly volume?: number;
}

export function solidOf(featureId: Id, r: KernelResult, inputs: readonly TrackedShape[]): Solid {
  return { token: r.shape, tracked: trackShape(featureId, r, inputs), bounds: r.bounds, solids: r.solids, volume: r.volume };
}

/** Where a box is, for a message. */
function boxText(b: Bounds): string {
  const n = (v: number): string => String(Math.round(v * 100) / 100 + 0);
  return (['x', 'y', 'z'] as const).map((a, i) => `${a} ${n(b.min[i]!)} to ${n(b.max[i]!)}`).join(', ');
}

/** One binary boolean step. Provenance is carried from both inputs into the result. */
export async function booleanStep(ctx: EvalContext, featureId: Id, kind: BooleanKind, a: Solid, b: Solid): Promise<Solid> {
  const r = await ctx.kernel({ op: 'boolean', kind }, [a.token, b.token]);
  return solidOf(featureId, r, [a.tracked, b.tracked]);
}

/** All of them as one body. Joined in pairs, and the pairs in pairs: a line of text has dozens of regions, and a chain would go through all of it for each. */
export async function joinAll(ctx: EvalContext, featureId: Id, solids: readonly Solid[]): Promise<Solid | undefined> {
  let left = solids;
  while (left.length > 1) {
    const next: Solid[] = [];
    for (let i = 0; i < left.length; i += 2) next.push(i + 1 < left.length ? await booleanStep(ctx, featureId, 'fuse', left[i]!, left[i + 1]!) : left[i]!);
    left = next;
  }
  return left[0];
}

const EMPTY_MESSAGE: Record<BooleanKind, string> = {
  fuse: 'The join left nothing.',
  cut: 'Subtracting the tool body leaves nothing: the body would be empty. Nothing changed.',
  intersect: 'The bodies share no volume, so the intersection is empty. Nothing changed.',
};

/** A cut that changes the main body's volume by less than this (relative) changed nothing: the tool did not touch it. */
const CUT_NO_CHANGE = 1e-6;

/**
 * Whether the kernel result of a combine shows contact between the tool and the body. The kernel's solid count decides a
 * join: the result has fewer solids than the two inputs together only when they share a face or some volume (a tool inside
 * the body gives one solid). The volume decides a subtract: no change means the tool never touched the body. Results
 * without a solid count or volume (the fake kernel) use the history.
 */
function sharesMaterial(kind: BooleanKind, a: Solid, b: Solid, r: KernelResult): boolean {
  if (kind === 'fuse' && r.solids !== undefined && a.solids !== undefined && b.solids !== undefined) {
    return r.solids < a.solids + b.solids;
  }
  if (kind === 'cut' && r.volume !== undefined && a.volume !== undefined) {
    return Math.abs(r.volume - a.volume) > CUT_NO_CHANGE * Math.abs(a.volume);
  }
  if (kind === 'intersect') return true;
  return touches(r.history);
}

/**
 * One combine step, judged from the solids. A tool that is apart from the body (their boxes leave a gap) is refused at once.
 * Otherwise the kernel runs, and a result that shows no shared material is refused too, naming the tool. A result with no
 * faces (a subtract that leaves nothing, or an intersect of bodies that share no volume) is refused in its own words.
 */
async function combineStep(ctx: EvalContext, featureId: Id, kind: BooleanKind, a: Solid, b: Solid, tool: Id): Promise<Solid> {
  const name = ctx.doc.features.find((f) => f.id === tool)?.name ?? tool;
  const apart = contactOf(a.bounds, b.bounds) === 'apart';
  if (apart) throw noContact(a, b, name);
  let r: KernelResult;
  try {
    r = await ctx.kernel({ op: 'boolean', kind }, [a.token, b.token]);
  } catch (err) {
    if (isKernelFailure(err) && /left no faces/.test(err.message)) throw fail('BOOLEAN_EMPTY', EMPTY_MESSAGE[kind]);
    throw err;
  }
  if (!sharesMaterial(kind, a, b, r)) throw noContact(a, b, name);
  return solidOf(featureId, r, [a.tracked, b.tracked]);
}

/** The refusal for a tool that shares no material with the body: an edge or point meeting is said as such. */
function noContact(a: Solid, b: Solid, name: string): unknown {
  if (contactOf(a.bounds, b.bounds) === 'edge') {
    return fail('BOOLEAN_EDGE_CONTACT', `The tool body '${name}' touches the body only along an edge or at a point, so there is nothing to combine. Nothing changed.`);
  }
  return fail('BOOLEAN_NO_CONTACT', `The tool body '${name}' does not touch the body, so there is nothing to combine. Nothing changed.`);
}

/**
 * Sweeps every region of the profile in its own kernel operation, then joins the sweeps one by
 * one. A kernel step makes one region at a time (ADR-006).
 */
export async function sweepRegions(
  featureId: Id,
  regions: readonly ProfileRegion[],
  ctx: EvalContext,
  step: (region: ProfileRegion) => KernelOp,
): Promise<Solid> {
  const solids: Solid[] = [];
  for (const region of regions) solids.push(solidOf(featureId, await ctx.kernel(step(region), []), []));
  const all = await joinAll(ctx, featureId, solids);
  if (all === undefined) throw fail('NO_PROFILE', 'the profile has no regions');
  return all;
}

/** Combines a newly created solid into the feature's body, or makes it a new body. */
/** The part of a creation feature that decides where its solid goes: a new body, or an operation on the target body. */
export interface CreationFeature {
  readonly id: Id;
  readonly operation: BodyOperation;
  readonly target?: Id;
}

/**
 * For a cut beside the body: the same two places in the numbers of its sketch, where the correction has to be written.
 * On a face that looks down or back, y of the sketch runs against the model, and the model numbers alone do not show it.
 */
function besideInSketch(shape: Bounds, body: Bounds, frame: PlaneFrame): string {
  const along = (b: Bounds, d: V3): [number, number] => {
    const at = (up: boolean): number => [0, 1, 2].reduce((sum, k) => sum + ((d[k]! > 0 === up ? b.max[k]! : b.min[k]!) - frame.origin[k]!) * d[k]!, 0);
    return [at(false), at(true)];
  };
  const text = (r: readonly [number, number]): string => r.map((v) => String(Number(v.toFixed(2)) + 0)).join(' to ');
  const apart = (p: readonly [number, number], q: readonly [number, number]): boolean => Math.min(p[1], q[1]) - Math.max(p[0], q[0]) <= 1e-6;
  const out = ([['x', frame.xDir], ['y', yDirOf(frame)]] as const).flatMap(([name, dir]) => {
    const [mine, all] = [along(shape, dir), along(body, dir)];
    if (!apart(mine, all)) return [];
    const back = apart([-mine[1], -mine[0]], all) ? '' : `, so ${name} runs the other way here: put a minus before it`;
    return [` In the numbers of its sketch, the shape is at ${name} ${text(mine)} and the body at ${name} ${text(all)}${back}.`];
  });
  return out.join('');
}

export async function applyCreation(f: CreationFeature, created: Solid, ctx: EvalContext, frame?: PlaneFrame): Promise<FeatureOutput> {
  if (f.operation === 'newBody') {
    return outputOf([{ bodyId: f.id, token: created.token, sessionId: ctx.sessionId, tracked: created.tracked, bounds: created.bounds, solids: created.solids, volume: created.volume }]);
  }
  if (f.target === undefined) throw fail('NO_TARGET', `operation ${f.operation} needs a target body`);
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const label = ctx.doc.features.find((x) => x.id === f.id)?.name ?? f.id;
  const target = refuseUnsewn(found, `The ${f.operation} of "${label}"`);
  const kind: BooleanKind = f.operation === 'join' ? 'fuse' : f.operation === 'cut' ? 'cut' : 'intersect';
  const combined = await booleanStep(ctx, f.id, kind, target, created);
  // A cut in the wrong place must not pass as done. Results without a volume (the fake kernel) cannot tell.
  if (kind === 'cut' && target.volume !== undefined && combined.volume !== undefined && !(Math.abs(combined.volume - target.volume) > CUT_NO_CHANGE * Math.abs(target.volume))) {
    const [a, b] = [created.bounds, target.bounds];
    // The two reach into each other, and still nothing is removed: the place is empty, so to move the sketch is no help.
    if ([0, 1, 2].every((k) => Math.min(a.max[k]!, b.max[k]!) - Math.max(a.min[k]!, b.min[k]!) > 1e-6)) {
      throw fail('CUT_MISSES_BODY', `The cut "${label}" removes nothing: the body has no material there. Its shape is at ${boxText(a)}. If the hole or gap is there already, as it is when the outline was drawn with it, this step is not needed: remove it. Otherwise move the sketch.`);
    }
    throw fail('CUT_MISSES_BODY', `The cut "${label}" removes nothing: its shape is at ${boxText(created.bounds)}, and the body is at ${boxText(target.bounds)}.${(frame && besideInSketch(created.bounds, target.bounds, frame)) || ' Move the sketch, or make the cut go the other way.'}`);
  }
  return outputOf([{ bodyId: target.bodyId, token: combined.token, sessionId: ctx.sessionId, tracked: combined.tracked, bounds: combined.bounds, solids: combined.solids, volume: combined.volume }]);
}

export async function evalBoolean(f: BooleanFeature, ctx: EvalContext): Promise<Outcome> {
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const target = refuseUnsewn(found, `The boolean "${f.name}"`);
  if (f.tools.length === 0) throw fail('NO_TOOLS', 'a boolean needs at least one tool body');
  if (f.tools.includes(f.target)) throw fail('SELF_BOOLEAN', 'a body cannot be combined with itself');
  const kind: BooleanKind = f.op === 'union' ? 'fuse' : f.op === 'subtract' ? 'cut' : 'intersect';
  let acc: Solid = target;
  for (const t of f.tools) {
    const tool = ctx.bodyFor(t);
    if (!tool) throw bodyMissing(ctx, f.id, t, `tool body ${t} is not available`);
    refuseUnsewn(tool, `The boolean "${f.name}" (tool body ${t})`);
    acc = await combineStep(ctx, f.id, kind, acc, tool, t);
  }
  return { state: { state: 'ok' }, out: outputOf([{ bodyId: target.bodyId, token: acc.token, sessionId: ctx.sessionId, tracked: acc.tracked, bounds: acc.bounds, solids: acc.solids, volume: acc.volume }]) };
}
