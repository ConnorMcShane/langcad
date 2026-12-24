// The holes of threaded inserts. An insert is wider than its hole on purpose: it is pressed in hot and the plastic holds it. So its
// overlap with the part is no mistake, and what can be wrong is the hole: none, too narrow, too wide, too shallow, or too near an edge.

import { INSERT_ROOM, THREADED_INSERTS, type Compiled, type Diag, type TessellatedBody } from '@cad/document';
import type { PartHint } from './exploded';
import { Solid, type V3 } from './solid';

const ROUND = 16;
const STEP = 0.05;
/** The hole may be this much narrower or wider than the table says (mm, across). */
const PLAY = 0.3;

export function insertHoles(compiled: Compiled, made: readonly { readonly id: string; readonly visible: boolean }[], meshes: ReadonlyMap<string, TessellatedBody>, hints: ReadonlyMap<string, PartHint>): Diag[] {
  const inserts = compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'insert' && !f.suppressed ? [f] : []));
  if (inserts.length === 0) return [];
  const solids = made.flatMap((b) => { const s = b.visible && meshes.has(b.id) ? Solid.of([meshes.get(b.id)!]) : null; return s ? [s] : []; });
  if (solids.length === 0) return [];
  const full = (p: V3): boolean => solids.some((s) => s.has(p));
  return inserts.flatMap((f): Diag[] => {
    const s = THREADED_INSERTS[f.size]!;
    const k = 'XYZ'.indexOf(f.facing.replace('-', ''));
    const into = f.facing.startsWith('-') ? 1 : -1;
    const u = (k + 1) % 3;
    const want = `For ${f.size} cut a hole of ${s.hole} mm, ${Number((s.length + INSERT_ROOM.below).toFixed(1))} mm deep, from the face it is flush with, and put the insert at the open end of it, facing: the way the hole opens.`;
    const found = new Map<string, string>();
    for (const o of hints.get(f.id)?.places ?? []) {
      const at = (deep: number, r: number, i: number): V3 => {
        const w = ((i + 0.37) / ROUND) * 2 * Math.PI;
        return [0, 1, 2].map((c) => o[c]! + (c === k ? into * deep : c === u ? r * Math.cos(w) : r * Math.sin(w))) as unknown as V3;
      };
      const all = Array.from({ length: ROUND }, (_, i) => i);
      const where = `(${o.map((x) => Number(x.toFixed(2)) + 0).join(', ')})`;
      const say = (what: string, hint: string): void => { if (!found.has(what)) found.set(what, `${where}|${hint}`); };
      const depths = [0.15, 0.5, 0.85].map((x) => x * s.length);
      if (depths.some((d) => all.some((i) => full(at(d, 0.01, i))))) {
        say(all.some((i) => full(at(depths[0]!, 0.01, i))) ? 'has no hole to go into' : 'is longer than its hole is deep', want);
        continue;
      }
      // From the middle outwards: where the plastic begins, at the narrowest place.
      const wall = (d: number, i: number): number => { for (let r = STEP; r <= s.outside / 2 + STEP; r += STEP) if (full(at(d, r, i))) return r; return Infinity; };
      const walls = depths.flatMap((d) => all.map((i) => wall(d, i)));
      const narrow = 2 * Math.min(...walls);
      // The knurls must reach the plastic all the way round, at every depth.
      if (narrow < s.hole - PLAY) say('is in a hole that is too narrow, and would push the plastic out', want);
      else if (walls.some((r) => 2 * r > s.outside - 0.1)) say('has nothing to hold on to on some side: its hole is too wide, or lies partly outside the part', want);
      else if (depths.some((d) => all.some((i) => !full(at(d, s.outside / 2 + INSERT_ROOM.wall - 0.1, i))))) say(`has less than ${INSERT_ROOM.wall} mm of wall round it, which can bulge or crack`, `Move it away from the edge, or make the post round it at least ${Number((s.outside + 2 * INSERT_ROOM.wall).toFixed(1))} mm wide.`);
      if (all.some((i) => full(at(s.length + INSERT_ROOM.below - 0.2, 0.01, i)))) say('has no room under it for the plastic that it pushes down', want);
    }
    return [...found].map(([what, x]): Diag => {
      const [where, hint] = x.split('|') as [string, string];
      return { severity: 'warning', code: 'INSERT_HOLE', message: `the insert '${f.id}' at ${where} ${what}`, span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 }, hint };
    });
  });
}
