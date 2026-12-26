// Parts that a joint says are fixed to each other, and that only lie against each other: no screw, no pin in a hole, no pocket. In the
// view they move as one. The real ones fall apart, unless they are glued.

import type { Compiled } from '@cad/document';
import { canLeave, touches, type PartHint, type Way } from './exploded';
import type { Mechanism } from './moving';
import type { Solid } from './solid';
import { together } from './stays-on';

export const WAYS: readonly Way[] = ['X', '-X', 'Y', '-Y', 'Z', '-Z'];

export interface LaidOn {
  readonly body: string;
  readonly on: string;
}

export function laidOn(compiled: Compiled, m: Mechanism, solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): LaidOn[] {
  const bought = new Set(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' || f.kind === 'cable' ? [f.id] : [])));
  return m.joints.flatMap((j): LaidOn[] => {
    const own = solids.get(j.body);
    if (j.kind !== 'fixed' || !own || !solids.has(j.on) || bought.has(j.body)) return [];
    if ([...solids].some(([id, s]) => hints.get(id)?.thick && touches(own, s))) return [];
    const others = [...together(m, j.body, '')].flatMap((id) => (id !== j.body && solids.has(id) && !hints.get(id)?.bends ? [solids.get(id)!] : []));
    // A pin in a hole can leave two ways at most, and what stands in a groove three.
    return WAYS.filter((way) => others.every((s) => canLeave(own, s, way))).length >= 4 ? [{ body: j.body, on: j.on }] : [];
  });
}

export const laidOnLine = (x: readonly LaidOn[]): string => `- CHECK: ${x.map((p) => `${p.body} only lies against ${p.on}`).join(', ')}: no screw, pin or pocket holds ${x.length === 1 ? 'it' : 'them'}. Give ${x.length === 1 ? 'it' : 'each'} a peg that is pressed into a hole (+ tight), or a screw. If it is meant to be glued, tell the person`;
