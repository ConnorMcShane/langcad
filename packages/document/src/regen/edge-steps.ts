// Steps on the edges and faces of a body: fillet, chamfer and shell.

import { type ChamferFeature, type FilletFeature, LENGTH, type ShellFeature } from '@cad/language';
import { isKernelFailure, type KernelResult, type SubshapeAddr } from '../contracts/kernel';
import type { TrackedShape } from '../provenance/provenance';
import { bodyMissing } from './body-missing';
import { type EvalContext, type Outcome, outputOf, positive, refuseUnsewn, resolveAll, unsupported } from './step-context';
import { solidOf } from './solids';

/** With more edges than this, the search for the ones that work would take too long. */
const MOST_EDGES = 60;

/**
 * All edges at once, as asked. When that fails and there are several, one edge without room must not cost the others their
 * round: halves of the list are tried on top of what already works, so the edges that fail are found one by one. When fewer
 * than half of the edges work, the size is wrong and not an edge, and the first failure stands.
 */
async function asManyEdges(edges: readonly SubshapeAddr[], run: (some: readonly SubshapeAddr[]) => Promise<KernelResult>): Promise<{ result: KernelResult; left: readonly SubshapeAddr[] }> {
  try {
    return { result: await run(edges), left: [] };
  } catch (first) {
    if (!isKernelFailure(first) || first.code !== 'FAILED_OPERATION' || edges.length < 2 || edges.length > MOST_EDGES) throw first;
    let works: readonly SubshapeAddr[] = [];
    let result: KernelResult | undefined;
    const left: SubshapeAddr[] = [];
    const take = async (some: readonly SubshapeAddr[], known = false): Promise<void> => {
      if (left.length * 2 > edges.length) throw first;
      if (!known) {
        try {
          const next = [...works, ...some];
          result = await run(next);
          works = next;
          return;
        } catch (e) {
          if (!isKernelFailure(e) || e.code !== 'FAILED_OPERATION') throw e;
        }
      }
      if (some.length === 1) {
        left.push(some[0]!);
        return;
      }
      const mid = Math.ceil(some.length / 2);
      await take(some.slice(0, mid));
      await take(some.slice(mid));
    };
    await take(edges, true);
    if (!result || left.length * 2 > edges.length) throw first;
    return { result, left };
  }
}

/** Where edges lie, by the steps that made the faces on both sides of each. */
function between(edges: readonly SubshapeAddr[], tracked: TrackedShape): readonly (readonly string[])[] {
  const maker = new Map(tracked.items.flatMap((i) => (i.kind === 'face' ? [[i.key, i.createdBy] as const] : [])));
  return edges.map((e) => {
    const key = tracked.items.find((i) => i.kind === 'edge' && i.index === e.index)?.key ?? '';
    return [...new Set(key.replace(/#.*$/, '').split('&').flatMap((k) => maker.get(k) ?? []))].sort();
  });
}

export async function evalEdgeOp(f: FilletFeature | ChamferFeature, ctx: EvalContext): Promise<Outcome> {
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const input = refuseUnsewn(found, `The ${f.kind} of "${f.name}"`);
  const size = f.kind === 'fillet' ? positive(f.radius, LENGTH, ctx.values, 'radius') : positive(f.distance, LENGTH, ctx.values, 'distance');
  const edges: SubshapeAddr[] = resolveAll(f.edges, input.tracked, ctx.resolve).map((index) => ({ input: 0, kind: 'edge', index }));
  const run = (some: readonly SubshapeAddr[]): Promise<KernelResult> => ctx.kernel(f.kind === 'fillet' ? { op: 'fillet', radius: size, edges: some } : { op: 'chamfer', distance: size, edges: some }, [input.token]);
  const { result, left } = await asManyEdges(edges, run);
  const solid = solidOf(f.id, result, [input.tracked]);
  const skipped = left.length > 0 ? { summary: `${left.length} of ${edges.length} edges stayed sharp: they have no room for this size.`, leftSharp: { of: edges.length, beside: between(left, input.tracked) } } : {};
  return { state: { state: 'ok', ...skipped }, out: outputOf([{ bodyId: input.bodyId, token: solid.token, sessionId: ctx.sessionId, tracked: solid.tracked, bounds: solid.bounds, solids: solid.solids, volume: solid.volume }]) };
}

/**
 * The hint for a shell that fails because a fillet or chamfer touches the open face. Measured in the kernel
 * (apps/web kernel-adapter tests and the document shell-hint test): the shell fails at every thickness then. Shelling
 * first and filleting the rim after works for radii below the wall thickness, so that order is the suggestion.
 */
export const SHELL_AFTER_FILLET_HINT =
  'A fillet or chamfer touches the open face, and the kernel cannot shell the solid at this thickness. Shell first, then fillet the rim: ' +
  'in tests with a 2 mm wall, radii of 0.5 to 1.5 mm built and a radius equal to the wall did not.';

/** True when an edge joins the given face to a fillet or chamfer face. Edge keys are "faceA&faceB"; blend faces carry "/gen:". */
export function blendTouchesFace(tracked: TrackedShape, faceKey: string): boolean {
  return tracked.items.some((item) => {
    if (item.kind !== 'edge' || !item.key.includes('/gen:')) return false;
    return item.key.startsWith(`${faceKey}&`) || item.key.endsWith(`&${faceKey}`);
  });
}

/** A kernel shell failure, with the cause named when a blend touches an open face. Anything else passes through. */
function shellFailure(err: unknown, f: ShellFeature, tracked: TrackedShape): unknown {
  if (!isKernelFailure(err) || err.code !== 'FAILED_OPERATION') return err;
  if (!f.openFaces.some((ref) => blendTouchesFace(tracked, ref.key))) return err;
  // The kernel's own message is kept as it is. The cause is the blend, so the explanation goes in likelyCause.
  return Object.assign(new Error(err.message), {
    name: 'KernelError',
    code: 'FAILED_OPERATION',
    reason: 'SHELL_FAILED',
    likelyCause: SHELL_AFTER_FILLET_HINT,
  });
}

export async function evalShell(f: ShellFeature, ctx: EvalContext): Promise<Outcome> {
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const input = refuseUnsewn(found, `The shell of "${f.name}"`);
  if (f.direction !== 'inward') throw unsupported('outward shell');
  const thickness = positive(f.thickness, LENGTH, ctx.values, 'thickness');
  const openFaces: SubshapeAddr[] = resolveAll(f.openFaces, input.tracked, ctx.resolve).map((index) => ({ input: 0, kind: 'face', index }));
  const result = await ctx.kernel({ op: 'shell', thickness, openFaces }, [input.token]).catch((err: unknown) => {
    throw shellFailure(err, f, input.tracked);
  });
  const solid = solidOf(f.id, result, [input.tracked]);
  return { state: { state: 'ok' }, out: outputOf([{ bodyId: input.bodyId, token: solid.token, sessionId: ctx.sessionId, tracked: solid.tracked, bounds: solid.bounds, solids: solid.solids, volume: solid.volume }]) };
}
