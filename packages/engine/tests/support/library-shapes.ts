// Builds parts of the library on the real kernel: each is one closed solid of the size it says, and goes with the holes it asks for.
// Some parts share one program, which is quicker. The parts are shared out over a few test files that can run side by side; every part is in one.
import { describePart, isoMetricHole, PART_LIBRARY, reachOf } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram } from '../../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../../src/headless';

const PER_BUILD = 6;
export const SHARES = 4;

/** A board with something on its underside lies on posts: it is held that much higher. */
const liftOf = (id: string): number => (PART_LIBRARY[id]!.sits === 'on' ? Math.max(0, -reachOf(PART_LIBRARY[id]!).min[2]) : 0);

const n = (x: number): string => String(Number(x.toFixed(2)) + 0);

function panelAndPart(id: string, k: number, x0: number): string {
  const p = PART_LIBRARY[id]!;
  const clear = p.screws && isoMetricHole(p.screws.size)!.clearance.normal;
  const at = (a: readonly [number, number] = [0, 0]): string => `(${x0 + a[0]}, ${a[1]})`;
  const shapes = [
    ...(p.openings ?? []).map((o, i) => ('round' in o ? `o${i} = circle(center: ${at(o.at)}, diameter: ${o.round})` : `o${i} = rect(center: ${at(o.at)}, size: (${o.box.join(', ')}))`)),
    ...(p.screws && !p.screws.back ? p.screws.at.map((a, i) => `s${i} = circle(center: ${at(a)}, diameter: ${clear})`) : []),
  ];
  const { min, max } = reachOf(p);
  const size = [0, 1].map((i) => 2 * Math.max(-min[i]!, max[i]!) + 20);
  // What sits behind its panel has it in front. Everything else stands on it.
  return `face${k} = sketch(on: XY) {
  r = rect(center: (${x0}, 0), size: (${size.join(', ')}))
  ${shapes.join('\n  ')}
}
panel${k} = extrude(face${k}, distance: ${Math.min(p.panel ?? 3, 3)} mm${p.sits === 'behind' ? '' : ', flip: true'})
bought${k} = part("${id}", at: (${x0}, 0, ${liftOf(id)}))
`;
}

export function libraryShapes(share: number): void {
  const ids = Object.keys(PART_LIBRARY).filter((_, i) => i % SHARES === share);
  const builds = Array.from({ length: Math.ceil(ids.length / PER_BUILD) }, (_, i) => ids.slice(i * PER_BUILD, (i + 1) * PER_BUILD));
  let engine: HeadlessEngine;
  beforeAll(() => {
    engine = createHeadlessEngine();
  });
  afterAll(() => engine.dispose());

  describe(`the shapes of the parts library, share ${share + 1} of ${SHARES}`, () => {
    it.each(builds.map((b) => [b.join(', '), b] as const))('%s', async (_name, some) => {
      let x = 0;
      const places = some.map((id) => {
        const { min, max } = reachOf(PART_LIBRARY[id]!);
        const half = Math.ceil(Math.max(-min[0], max[0])) + 20;
        x += half;
        const mid = x;
        x += half;
        return mid;
      });
      const b = await buildProgram(engine, `model("A")\n${some.map((id, k) => panelAndPart(id, k, places[k]!)).join('')}`);
      expect(b.report.diagnostics.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
      some.forEach((id, k) => {
        const f = b.report.bodies.find((q) => q.id === `bought${k}`)!;
        expect(`${id}: ${f.solids} solid`).toBe(`${id}: 1 solid`);
        const [x0, x1] = [f.min[0]! - places[k]!, f.max[0]! - places[k]!];
        expect(describePart(id)).toContain(`x ${n(x0)} to ${n(x1)}, y ${n(f.min[1]!)} to ${n(f.max[1]!)}, ${n(liftOf(id) - f.min[2]!)} behind at and ${n(f.max[2]! - liftOf(id))} in front`);
      });
    }, 60_000);
  });
}
