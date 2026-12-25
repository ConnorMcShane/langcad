// Parts that cannot be put in: which step stands in the way, and what to change. A cap that is one piece with its axle looks right in
// every picture, and no wheel can go on.

import type { Compiled, Diag, RegenResult, TessellatedBody } from '@cad/document';
import type { FitStep, InWay } from './exploded';

const AXIS = { X: 0, Y: 1, Z: 2 } as const;

/** The step that made the face at a place, looking along an axis. */
function stepAt(x: InWay, result: RegenResult, meshes: ReadonlyMap<string, TessellatedBody>): string | undefined {
  const k = AXIS[x.way.replace('-', '') as keyof typeof AXIS];
  const [u, v] = [(k + 1) % 3, (k + 2) % 3];
  let best: { readonly face: number; readonly away: number } | undefined;
  for (const f of meshes.get(x.body)?.faces ?? []) {
    for (let i = 0; i + 2 < f.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((m) => [0, 1, 2].map((d) => f.positions[f.indices[i + m]! * 3 + d]!)) as [number[], number[], number[]];
      const area = (b[u]! - a[u]!) * (c[v]! - a[v]!) - (c[u]! - a[u]!) * (b[v]! - a[v]!);
      if (Math.abs(area) < 1e-12) continue;
      const s = ((x.at[u]! - a[u]!) * (c[v]! - a[v]!) - (c[u]! - a[u]!) * (x.at[v]! - a[v]!)) / area;
      const t = ((b[u]! - a[u]!) * (x.at[v]! - a[v]!) - (x.at[u]! - a[u]!) * (b[v]! - a[v]!)) / area;
      if (s < -1e-3 || t < -1e-3 || s + t > 1 + 1e-3) continue;
      const away = Math.abs(a[k]! + s * (b[k]! - a[k]!) + t * (c[k]! - a[k]!) - x.at[k]!);
      if (!best || away < best.away) best = { face: f.index, away };
    }
  }
  return best && result.bodies.get(x.body)?.tracked.items.find((i) => i.kind === 'face' && i.index === best.face)?.createdBy;
}

export function noWayIn(compiled: Compiled, result: RegenResult, fit: readonly FitStep[], meshes: ReadonlyMap<string, TessellatedBody>, overlaps: readonly { readonly a: string; readonly b: string }[]): Diag[] {
  const order = new Map(compiled.document.features.map((f, i) => [f.id, i]));
  const joined = (id: string | undefined): id is string => compiled.document.features.some((f) => f.id === id && 'operation' in f && f.operation === 'join');
  const causes = new Set<string>();
  // A part that is in another one is reported as that, and is stuck because of it.
  return fit.filter((s) => s.stuck && !overlaps.some((o) => o.a === s.body || o.b === s.body)).flatMap((s): Diag[] => {
    const met = (s.inWay ?? []).map((x) => ({ ...x, step: stepAt(x, result, meshes) }));
    // The step that was added last closes the way that was open before it.
    const last = met.filter((x) => joined(x.step)).sort((a, b) => order.get(b.step!)! - order.get(a.step!)!)[0];
    // Four wheels behind two caps are two things to change, not four.
    if (last && causes.has(last.step!)) return [];
    if (last) causes.add(last.step!);
    const list = met.map((x) => `${x.way}: ${x.step === undefined || x.step === x.body ? x.body : `${x.step} of ${x.body}`}`).join(', ');
    return [{
      severity: 'warning', code: 'NO_WAY_IN', span: compiled.steps.get(s.body)?.span ?? { start: 0, end: 0 },
      message: `'${s.body}' cannot be put in its place: something blocks it each way (${list}), and also square to its own faces and in two moves`,
      hint: `${last ? `'${last.step}' is one piece with '${last.body}'. Leave its join: out, so that it is a part of its own that goes on after '${s.body}', and give it a pin or a hole to hold it.` : 'Give it a way in, or split a part.'} It may stay so only when it snaps in, or when the person asked for a part that is printed in place.`,
    }];
  });
}
