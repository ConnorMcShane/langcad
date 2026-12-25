// Regeneration of Loft (P7-02). Each section is one sketch region (an outer loop, no holes), on its own sketch plane, so
// sections may sit on offset planes. The kernel joins them in order into one solid; `endPoint` ends it at a point (a vertex
// of a body, or a point of a sketch). The result is combined as an extrude is.

import { localToModel, type LoftFeature, type PlaneFrame, type V3 } from '@cad/language';
import { isKernelFailure, type KernelOp, type ProfileRegion } from '../../contracts/kernel';
import { trackedForRef } from '../axis';
import { applyCreation, solidOf, type Solid } from '../solids';
import { fail, resolveAll, type EvalContext, type Outcome } from '../step-context';
import { selectProfiles } from '../selected-profiles';
import { kernelWords } from './creation-errors';

/** One section of a loft: its plane and its outer loop. */
interface Section {
  readonly frame: PlaneFrame;
  readonly region: ProfileRegion;
}

/** The sections, in the order the feature lists them. Each is one outer loop; a section with a hole is refused. */
export function sectionsOf(f: LoftFeature, ctx: EvalContext): Section[] {
  const owner = `loft "${f.name}"`;
  if (f.profiles.length < (f.endPoint === undefined ? 2 : 1)) throw fail('TOO_FEW_SECTIONS', `${owner}: a loft needs two or more sections, or one section and an end point`);
  const out: Section[] = [];
  for (const [i, p] of f.profiles.entries()) {
    const sel = selectProfiles([p], ctx);
    if (sel.regions.length !== 1) throw fail('SECTION_REGIONS', `${owner}: section ${i + 1} does not give one region. Pick one closed outline.`);
    const region = sel.regions[0]!;
    if (region.holes.length > 0) {
      throw fail('LOFT_HOLES', `${owner}: section ${i + 1} has a hole. A loft takes outer outlines only in this build. Use a sweep for a hollow section, or take the hole out after the loft.`);
    }
    out.push({ frame: sel.frame, region });
  }
  return out;
}

/** The apex point of a loft's end, in model coordinates, or undefined when the loft has no end point. */
export function apexOf(f: LoftFeature, ctx: EvalContext): V3 | undefined {
  const e = f.endPoint;
  if (e === undefined) return undefined;
  const owner = `loft "${f.name}"`;
  if (e.kind === 'sketchPoint') {
    const sketch = ctx.upstream(e.sketchId)?.sketch;
    const p = sketch?.points[e.point];
    if (!sketch || !p) throw fail('POINT_LOST', `${owner}: the point it ends at is not in its sketch any more`);
    return localToModel(sketch.frame, [p.x, p.y]);
  }
  const tracked = trackedForRef(e.vertex, ctx);
  if (!tracked) throw fail('VERTEX_LOST', `${owner}: the vertex it ends at is not in the model any more. Pick the vertex again.`);
  const [index] = resolveAll([e.vertex], tracked, ctx.resolve);
  const item = tracked.items.find((i) => i.kind === 'vertex' && i.index === index);
  if (!item) throw fail('VERTEX_LOST', `${owner}: the vertex it ends at is not in the model any more. Pick the vertex again.`);
  return [...item.fingerprint.centroid] as V3;
}

/** The solid the loft makes, not yet combined with a body. */
export async function loftSolid(f: LoftFeature, ctx: EvalContext): Promise<Solid> {
  const sections = sectionsOf(f, ctx);
  const apex = apexOf(f, ctx);
  const op: KernelOp = { op: 'loft', sections, ruled: f.ruled, ...(apex ? { apex } : {}) };
  try {
    return solidOf(f.id, await ctx.kernel(op, []), []);
  } catch (err) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The loft');
    throw err;
  }
}

export async function evalLoft(f: LoftFeature, ctx: EvalContext): Promise<Outcome> {
  return { state: { state: 'ok' }, out: await applyCreation(f, await loftSolid(f, ctx), ctx) };
}
