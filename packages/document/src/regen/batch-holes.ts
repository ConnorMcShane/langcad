// One body boolean for all the hole instances of a pattern.
//
// Cutting one hole at a time makes each boolean work on a body that already has every earlier hole in it, so a 50-hole
// pattern costs far more than 50 small cuts (the cut time grows with the face count). Here every cutter is built, the
// cutters are fused in a balanced tree (fuses of small tools that do not touch the body), and the body is cut once.
//
// The names stay the same as the one-at-a-time cut: every cutter face keeps its point key ("lat:<key>/<role>", with the
// instance tag in the key), so the result is tracked by the same names. A touch is still judged per point, from the
// history of the walls, so an instance that misses is still reported by its number.
//
// When any part of that is refused (a hole that misses, a kernel failure, or an overlap that merges the walls of two
// holes), this returns undefined and the caller cuts one hole at a time, which reports the exact instance. The
// discarded tokens are released by the regenerator's ledger, as for any evaluation that is not kept.

import { localToModel, type V3 } from '@cad/language';
import { isKernelFailure, type ShapeToken } from '../contracts/kernel';
import { cutPlan, revolveCutter, WALL_ROLES, type HoleSetInput } from './holes';
import { FeatureFailure, type EvalContext } from './step-context';
import { trackShape, type TrackedShape } from '../provenance/provenance';
import type { BodyState } from './types';

interface Tool {
  readonly token: ShapeToken;
  readonly tracked: TrackedShape;
}

/** Cuts every hole of every set from `target` with one body boolean. Undefined when the set is refused, and must be cut one at a time. */
export async function batchHoleCut(target: BodyState, sets: readonly HoleSetInput[], creatorId: string, ctx: EvalContext): Promise<BodyState | undefined> {
  try {
    const pointKeys: string[] = [];
    const cutters: Tool[] = [];
    for (const set of sets) {
      const { spec, axis } = cutPlan(set);
      for (const p of set.points) {
        const centre: V3 = localToModel(set.frame, [p.x, p.y]);
        const cutter = await revolveCutter(set, p, centre, axis, spec, ctx);
        pointKeys.push(p.key);
        cutters.push({ token: cutter.token, tracked: cutter.tracked });
      }
    }
    if (cutters.length === 0) return undefined;
    const tool = await fuseTree(creatorId, cutters, ctx);

    // The walls of the whole tool, by face index, each labelled with the point key its name carries.
    const wallPoint = new Map<number, string>();
    for (const item of tool.tracked.items) {
      if (item.kind !== 'face') continue;
      const m = /lat:(.*)\/([^/]*)$/.exec(item.key);
      if (m && WALL_ROLES.has(m[2]!)) wallPoint.set(item.index, m[1]!);
    }

    const cut = await ctx.kernel({ op: 'boolean', kind: 'cut' }, [target.token, tool.token]);
    const touched = new Set<string>();
    for (const m of cut.history) {
      if (m.from.input !== 1 || m.from.kind !== 'face' || m.relation === 'deleted' || m.to.length === 0) continue;
      const point = wallPoint.get(m.from.index);
      if (point !== undefined) touched.add(point);
    }
    if (pointKeys.some((k) => !touched.has(k))) return undefined;
    return {
      bodyId: target.bodyId,
      token: cut.shape,
      sessionId: ctx.sessionId,
      tracked: trackShape(creatorId, cut, [target.tracked, tool.tracked]),
      bounds: cut.bounds, solids: cut.solids, volume: cut.volume,
    };
  } catch (err) {
    if (err instanceof FeatureFailure || isKernelFailure(err)) return undefined;
    throw err;
  }
}

/** Fuses the tools pairwise, round by round, until one is left. Each fuse is of two tools, never of the body. */
async function fuseTree(creatorId: string, tools: readonly Tool[], ctx: EvalContext): Promise<Tool> {
  let level: Tool[] = [...tools];
  while (level.length > 1) {
    const next: Tool[] = [];
    for (let i = 0; i + 1 < level.length; i += 2) {
      const a = level[i]!;
      const b = level[i + 1]!;
      const fused = await ctx.kernel({ op: 'boolean', kind: 'fuse' }, [a.token, b.token]);
      next.push({ token: fused.shape, tracked: trackShape(creatorId, fused, [a.tracked, b.tracked]) });
    }
    if (level.length % 2 === 1) next.push(level[level.length - 1]!);
    level = next;
  }
  return level[0]!;
}
