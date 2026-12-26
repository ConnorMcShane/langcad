// Which way up a part prints best: the six ways to lay it with an axis upright, compared by how much hangs in the air. Arithmetic on
// the triangles of the finished shape. The report for the assistant and the print check panel both use it.

import type { BodyFacts3D, PrintCheck } from './report';
import type { TessellatedBody } from '@cad/document';

export type Up = 'z' | '-z' | 'x' | '-x' | 'y' | '-y';
/** The way it is drawn comes first: between equals it stays as it is. */
const UPS: readonly Up[] = ['z', '-z', 'x', '-x', 'y', '-y'];
/** The same limit as the overhang check: 45 degrees. */
const STEEP = -Math.cos(Math.PI / 4) - 1e-3;
const FLAT = -0.999;

export interface WayUp {
  readonly up: Up;
  /** What hangs over by more than 45 degrees (mm2). */
  readonly overhang: number;
  /** What lies flat on the plate (mm2). */
  readonly base: number;
  readonly height: number;
}

interface Triangles {
  readonly positions: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
}

export function waysUp(meshes: readonly Triangles[]): WayUp[] {
  const sums = UPS.map((up) => ({ up, k: 'xyz'.indexOf(up.at(-1)!), s: up.startsWith('-') ? -1 : 1, low: Infinity, high: -Infinity, overhang: 0, base: 0 }));
  for (const m of meshes) for (let i = 0; i < m.indices.length; i++) for (const w of sums) {
    const h = w.s * m.positions[m.indices[i]! * 3 + w.k]!;
    if (h < w.low) w.low = h;
    if (h > w.high) w.high = h;
  }
  for (const m of meshes) for (let i = 0; i + 2 < m.indices.length; i += 3) {
    const at = (c: number, k: number): number => m.positions[m.indices[i + c]! * 3 + k]!;
    const [u, v] = [1, 2].map((c) => [0, 1, 2].map((k) => at(c, k) - at(0, k))) as [number[], number[]];
    const cross = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const len = Math.hypot(...cross);
    if (len === 0) continue;
    for (const w of sums) {
      const down = (w.s * cross[w.k]!) / len;
      if (down > STEEP) continue;
      if (Math.max(...[0, 1, 2].map((c) => w.s * at(c, w.k))) - w.low < 0.01) { if (down < FLAT) w.base += len / 2; } else w.overhang += len / 2;
    }
  }
  return sums.map((w) => ({ up: w.up, overhang: w.overhang, base: w.base, height: w.high - w.low }));
}

/** A base much smaller than the best one does not hold the part. */
const HOLDS = 0.1;
/** Higher than this many times the width of its base a part wobbles while it prints, and a rod that stands breaks between two layers. */
const SLIM = 5;
/** Overhang that is not worth turning a part for (mm2). */
const LITTLE = 20;

/** The ways that stand firmly on the plate. */
function firm(ways: readonly WayUp[]): WayUp[] {
  const widest = Math.max(...ways.map((w) => w.base));
  return ways.filter((w) => w.base > 1 && w.base >= HOLDS * widest && w.height <= SLIM * Math.sqrt(w.base));
}

/** The best way up, when it is clearly better than `now`. */
export function betterWay(ways: readonly WayUp[], now: Up = 'z'): { readonly now: WayUp; readonly best: WayUp } | undefined {
  const current = ways.find((w) => w.up === now);
  const good = firm(ways);
  if (!current || good.length === 0) return undefined;
  const least = Math.min(...good.map((w) => w.overhang));
  const best = good.filter((w) => w.overhang <= least + LITTLE).sort((a, b) => b.base - a.base || a.height - b.height)[0]!;
  return best.up !== now && current.overhang > Math.max(LITTLE, 2 * best.overhang) ? { now: current, best } : undefined;
}

/** The way to print it: as it is drawn, unless another way is clearly better, or it does not stand firmly as it is drawn. */
export function wayToPrint(ways: readonly WayUp[]): Up {
  const better = betterWay(ways);
  if (better) return better.best.up;
  const good = firm(ways);
  if (good.length === 0 || good.some((w) => w.up === 'z')) return ways.some((w) => w.up === 'z') ? 'z' : ways[0]!.up;
  return good.reduce((a, b) => (b.overhang < a.overhang - LITTLE || (b.overhang <= a.overhang + LITTLE && b.base > a.base) ? b : a)).up;
}

export const LAID: Readonly<Record<Up, string>> = {
  z: 'as it is drawn', '-z': 'upside down', x: 'with its right side (+X) up', '-x': 'with its left side (-X) up', y: 'with its back (+Y) up', '-y': 'with its front (-Y) up',
};

/** For the report: the parts that print better another way up. They stay as they are drawn. */
export function layParts(made: readonly BodyFacts3D[], meshes: ReadonlyMap<string, TessellatedBody>): PrintCheck[] {
  const ways = new Map<Up, string[]>();
  for (const b of made) {
    const faces = b.visible ? meshes.get(b.id)?.faces : undefined;
    const better = faces && betterWay(waysUp(faces));
    if (better) ways.set(better.best.up, [...(ways.get(better.best.up) ?? []), `${b.id} (overhang ${Math.round(better.now.overhang)} mm2 as drawn, ${Math.round(better.best.overhang)} mm2 this way)`]);
  }
  if (ways.size === 0) return [];
  return [{ ok: true, name: 'way up', text: `for printing, lay ${[...ways].map(([up, ids]) => `${LAID[up]}: ${ids.join(', ')}`).join('; ')}. Tell the person, and leave them in the program as they are` }];
}
