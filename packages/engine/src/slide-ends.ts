// Whether something stops a part that slides. The numbers of a slider are only what the view shows: the real part goes on until it meets
// something. A drawer may come out, so this is told as a fact and is no fault.

import { canLeave, type PartHint, type Way } from './exploded';
import type { Mechanism } from './moving';
import type { Solid } from './solid';
import { together } from './stays-on';

export interface OpenEnd {
  readonly drive: string;
  readonly ways: readonly Way[];
}

/** All that goes along with a body: what is attached to it, and what turns or slides on that. */
function carried(m: Mechanism, body: string, on: string): Set<string> {
  const out = together(m, body, on);
  for (let n = -1; n !== out.size; ) {
    n = out.size;
    for (const j of m.joints) if ((j.kind === 'hinge' || j.kind === 'slider') && j.on !== undefined && out.has(j.on) && !out.has(j.body)) for (const x of together(m, j.body, j.on)) out.add(x);
  }
  return out;
}

export function openEnds(m: Mechanism, solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): OpenEnd[] {
  return m.joints.flatMap((j): OpenEnd[] => {
    const k = j.kind === 'slider' ? j.line.dir.findIndex((x) => Math.abs(x) > 1 - 1e-6) : -1;
    // What a rod pushes goes no further than the rod lets it.
    if (j.kind !== 'slider' || j.on === undefined || k < 0 || m.loops?.follow.some((f) => f.id === j.id)) return [];
    const group = [...carried(m, j.body, j.on)].filter((id) => solids.has(id));
    const others = [...solids.keys()].filter((id) => !group.includes(id) && !hints.get(id)?.bends);
    // A gear rolls on past the end of its rack, and is not stopped by the teeth.
    const teeth = (a: string, b: string): boolean => m.joints.some((x) => x.kind === 'gears' && x.rolls?.on === b && (x.gear ?? x.body) === a);
    const ways = (['', '-'] as const).map((s) => `${s}${'XYZ'[k]}` as Way).filter((way) => group.every((a) => others.every((b) => teeth(a, b) || canLeave(solids.get(a)!, solids.get(b)!, way, Math.max(hints.get(a)?.bite ?? 0, hints.get(b)?.bite ?? 0)))));
    return group.length > 0 && others.length > 0 && ways.length > 0 ? [{ drive: j.id, ways }] : [];
  });
}
