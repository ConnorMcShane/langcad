// What an assembly is made of: the parts to make and the parts to buy, and what is known of each before its shape is looked at.

import { evaluateSource, isoMetricHole, shopName, type ModelDocument, type RegenResult } from '@cad/document';
import type { PartHint } from './exploded';
import type { Mechanism } from './moving';

export interface PartLine {
  readonly id: string;
  readonly count: number;
  readonly name: string;
  readonly get: 'make' | 'buy';
}

/** A nut goes on after its washer, and that after the screw. */
const LAST = { bearing: 1, screw: 2, washer: 3, nut: 4 } as const;

/** What is known of the bought parts before their shapes are looked at. */
export function partHints(doc: ModelDocument, m: Pick<Mechanism, 'joints'>): Map<string, PartHint> {
  const moves = new Set(m.joints.map((j) => j.body));
  const holds = m.joints.flatMap((j) => ('on' in j && j.on !== undefined && !moves.has(j.on) ? [[j.on, { still: true }] as const] : []));
  return new Map<string, PartHint>([...holds, ...doc.features.flatMap((f) => {
    if (f.kind !== 'standardPart') return [];
    const h = f.part === 'screw' ? isoMetricHole(f.size) : undefined;
    return [[f.id, { facing: f.facing, last: LAST[f.part], ...(h ? { bite: (h.nominal - h.tapDrill) / 2 } : {}) }] as const];
  })]);
}

/** What the assembly is made of. The same bought part on two lines of the program is one line here. */
export function partsList(doc: ModelDocument, bodies: readonly { readonly id: string; readonly name: string; readonly visible: boolean }[], params: RegenResult['paramValues']): PartLine[] {
  const env = new Map(doc.parameters.flatMap((p) => {
    const v = params.get(p.id);
    return v ? [[p.name, v] as const] : [];
  }));
  const value = (expr: string): number | undefined => {
    const v = evaluateSource(expr, env);
    return v.kind === 'num' ? v.value : undefined;
  };
  const buy = new Map<string, PartLine>();
  const make: PartLine[] = [];
  for (const b of bodies) {
    const f = doc.features.find((x) => x.id === b.id);
    if (f?.kind !== 'standardPart') {
      if (b.visible) make.push({ id: b.id, count: 1, name: b.name, get: 'make' });
      continue;
    }
    const name = shopName(f.part, f.size, f.head, f.length ? value(f.length.expr) : undefined);
    const known = buy.get(name);
    buy.set(name, { id: known?.id ?? b.id, count: (known?.count ?? 0) + f.places.length, name, get: 'buy' });
  }
  return buy.size === 0 && make.length < 2 ? [] : [...make, ...buy.values()];
}
