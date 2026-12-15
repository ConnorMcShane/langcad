// Sketch builders shared by the tests. Geometry is in mm; constraints use the public SketchInput shapes.
import type { SketchConstraint, SketchEntity, SketchInput, ConstraintKind } from '../src/types';

export function pt(id: string, x: number, y: number): SketchEntity {
  return { id, kind: 'point', x, y };
}
export function line(id: string, start: string, end: string): SketchEntity {
  return { id, kind: 'line', start, end };
}
export function circle(id: string, center: string, radius: number): SketchEntity {
  return { id, kind: 'circle', center, radius };
}
export function arc(id: string, center: string, start: string, end: string): SketchEntity {
  return { id, kind: 'arc', center, start, end };
}
let counter = 0;
export function con(k: ConstraintKind, id?: string, enabled = true): SketchConstraint {
  counter++;
  return { id: id ?? `c${counter}`, enabled, constraint: k };
}
export function sketch(entities: SketchEntity[], constraints: SketchConstraint[]): SketchInput {
  return { entities, constraints };
}

/** Rectangle with corners P0 (origin) to P2, sides L0 (bottom), L1 (right), L2 (top), L3 (left). */
export function rectangle(w: number, h: number, opts: { fixCorner?: boolean; dims?: boolean } = {}): SketchInput {
  const ents: SketchEntity[] = [
    pt('P0', 0.3, -0.2), pt('P1', w + 4, 3), pt('P2', w + 2, h + 3), pt('P3', -2, h + 1),
    line('L0', 'P0', 'P1'), line('L1', 'P1', 'P2'), line('L2', 'P2', 'P3'), line('L3', 'P3', 'P0'),
  ];
  const cs: SketchConstraint[] = [
    con({ kind: 'horizontal', line: 'L0' }, 'h0'),
    con({ kind: 'vertical', line: 'L1' }, 'v1'),
    con({ kind: 'horizontal', line: 'L2' }, 'h2'),
    con({ kind: 'vertical', line: 'L3' }, 'v3'),
  ];
  if (opts.fixCorner !== false) cs.push(con({ kind: 'fixed', point: { entity: 'P0', point: 'self' } }, 'fix0'));
  if (opts.dims !== false) {
    cs.push(con({ kind: 'horizontalDistance', a: { entity: 'P0', point: 'self' }, b: { entity: 'P1', point: 'self' }, value: w }, 'w'));
    cs.push(con({ kind: 'verticalDistance', a: { entity: 'P0', point: 'self' }, b: { entity: 'P3', point: 'self' }, value: h }, 'hgt'));
  }
  return sketch(ents, cs);
}

/** Chain of n lines of length 10 alternating horizontal and vertical, first point fixed at the origin. Jittered start. */
export function chain(n: number, withHV: boolean, noise = 1.0, seed = 7): SketchInput {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ents: SketchEntity[] = [];
  const cs: SketchConstraint[] = [];
  let tx = 0, ty = 0;
  for (let i = 0; i <= n; i++) {
    const jx = i === 0 ? 0 : (rnd() * 2 - 1) * noise;
    const jy = i === 0 ? 0 : (rnd() * 2 - 1) * noise;
    ents.push(pt(`p${i}`, tx + jx, ty + jy));
    if (i < n) {
      if (i % 2 === 0) tx += 10; else ty += 10;
    }
  }
  cs.push(con({ kind: 'fixed', point: { entity: 'p0', point: 'self' } }, 'fix0'));
  for (let i = 0; i < n; i++) {
    ents.push(line(`l${i}`, `p${i}`, `p${i + 1}`));
    cs.push(con({ kind: 'distance', a: { entity: `p${i}`, point: 'self' }, b: { entity: `p${i + 1}`, point: 'self' }, value: 10 }, `len${i}`));
    if (withHV) {
      cs.push(i % 2 === 0
        ? con({ kind: 'horizontal', line: `l${i}` }, `h${i}`)
        : con({ kind: 'vertical', line: `l${i}` }, `v${i}`));
    }
  }
  return sketch(ents, cs);
}
