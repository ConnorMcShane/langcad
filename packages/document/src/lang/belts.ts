// Belts in a finished feature history. A belt is an extrude of a sketch with belt(...), so it is known by the curves of that shape.

import type { ModelDocument } from '../schema/types';

/** GT2: 2 mm from tooth to tooth (mm). The pitch line is where the belt keeps its length; `over` and `under` are its back and the foot of its teeth from there. */
export const GT2 = { pitch: 2, under: 0.254, over: 0.376 } as const;

/** How long a belt round two pulleys is: their pitch radii, and the distance between their middles (all in mm). */
export function beltLength(a: number, b: number, apart: number): number {
  const lean = Math.asin(Math.min(1, Math.abs(a - b) / apart));
  return 2 * apart * Math.cos(lean) + Math.max(a, b) * (Math.PI + 2 * lean) + Math.min(a, b) * (Math.PI - 2 * lean);
}

export interface Belt {
  /** Along its pitch line (mm), to the nearest whole tooth. */
  readonly length: number;
  /** How wide it is, as the program writes it. */
  readonly width?: string;
}

/** The bodies that are a belt, with what to buy for them. */
export function beltsOf(doc: ModelDocument): Map<string, Belt> {
  const sketches = new Map(doc.features.flatMap((f) => (f.kind === 'sketch' ? [[f.id, f] as const] : [])));
  return new Map(doc.features.flatMap((f): (readonly [string, Belt])[] => {
    if (f.kind !== 'extrude' || f.operation !== 'newBody') return [];
    const entities = sketches.get(f.profiles[0]?.sketchId ?? '')?.entities ?? [];
    const point = (id: string): { readonly x: number; readonly y: number } | undefined => {
      const e = entities.find((x) => x.id === id);
      return e?.kind === 'point' ? e : undefined;
    };
    const name = entities.find((e) => e.kind === 'arc' && /_out_1$/.test(e.id) && entities.some((x) => x.id === e.id.replace(/_out_1$/, '_in_3')))?.id.replace(/_out_1$/, '');
    const [c, d, p, q] = ['c1', 'c2', 'out_p1', 'out_p3'].map((x) => point(`${name}_${x}`));
    if (!c || !d || !p || !q) return [];
    const apart = (a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
    const length = beltLength(apart(c, p) - GT2.over, apart(d, q) - GT2.over, apart(c, d));
    return [[f.id, { length: GT2.pitch * Math.round(length / GT2.pitch), ...(f.extent.kind === 'blind' ? { width: f.extent.distance.expr } : {}) }] as const];
  }));
}
