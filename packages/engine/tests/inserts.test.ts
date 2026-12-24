// Threaded inserts of brass on the real kernel: their size, the overlap that is meant, and the holes that are wrong.
import { THREADED_INSERTS } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assemblyGuide, buildProgram, partHints, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const warnings = (b: Built): string[] => b.report.diagnostics.map((d) => `${d.code} ${d.message}`);
/** A block with one hole, a lid on it, and a screw through the lid into the insert. */
const box = (o: { hole?: number; depth?: number; x?: number; size?: string } = {}): string => `model("Box")
block_sketch = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 30)) }
block = extrude(block_sketch, distance: 15)
spots = sketch(on: block.top) { a = point((${o.x ?? 0}, 0)) }
${o.hole === 0 ? '' : `holes = hole(spots, diameter: ${o.hole ?? 4}, depth: ${o.depth ?? 6.7})`}
brass = insert("${o.size ?? 'M3'}", at: (${o.x ?? 0}, 0, 15))
`;
const LID = `lid_plane = plane(XY, offset: 15)
lid_sketch = sketch(on: lid_plane) {
  r = rect(center: (0, 0), size: (40, 30))
  h = circle(center: (0, 0), diameter: 3.4)
}
lid = extrude(lid_sketch, distance: 3)
bolt = screw("M3", length: 8, at: (0, 0, 18))
`;

describe('brass inserts', () => {
  it('each lies in its hole, flush with the face, and none is reported as a collision', async () => {
    const all = Object.entries(THREADED_INSERTS);
    const built = await Promise.all(all.map(([size, s]) => buildProgram(engine, box({ size, hole: s.hole, depth: s.length + 1 }))));
    built.forEach((b, i) => {
      const s = all[i]![1];
      expect(warnings(b)).toEqual([]);
      const f = b.report.bodies.find((x) => x.id === 'brass')!;
      expect(f.solids).toBe(1);
      expect([f.min[2], f.max[2], f.max[0]].map((x) => Number(x!.toFixed(2)))).toEqual([Number((15 - s.length).toFixed(2)), 15, s.outside / 2]);
    });
  });

  it('a lid screwed into an insert has no warnings, a list to buy from, and goes together insert first', async () => {
    const b = await buildProgram(engine, box() + LID);
    expect(warnings(b)).toEqual([]);
    expect(b.report.parts.filter((p) => p.get === 'buy').map((p) => p.name)).toEqual(['M3 brass heat-set insert, 5.7 mm long, 4.6 mm outside', 'M3 x 8 socket head screw, ISO 4762']);
    const order = b.report.fit.map((s) => s.body);
    expect(order.indexOf('brass')).toBeLessThan(order.indexOf('lid'));
    expect(order.indexOf('lid')).toBeLessThan(order.indexOf('bolt'));
    expect(b.report.fit.some((s) => s.stuck)).toBe(false);
  });

  it('the guide says how it goes in, as a step of its own', async () => {
    const b = await buildProgram(engine, box() + LID);
    const page = await assemblyGuide({ title: 'Box', bodies: b.meshes, names: new Map(b.report.bodies.map((x) => [x.id, x.name])), hints: partHints(b.compiled.document, b.mechanism, b.result!.paramValues), parts: b.report.parts, drives: [] });
    expect(page.match(/Step \d of \d<\/h2><p>[^/]*/g)?.[0]).toContain('Press in');
    expect(page).toContain('hot soldering iron');
  });

  it('is reported when it stands in a part that does not hold it', async () => {
    // A bar on the block, right over the middle of an insert that stands out of it.
    const b = await buildProgram(engine, `${box().replace('(0, 0, 15)', '(0, 0, 18)')}bar_plane = plane(XY, offset: 15)\nbar_sketch = sketch(on: bar_plane) { r = rect(center: (2, 0), size: (1.5, 20)) }\nbar = extrude(bar_sketch, distance: 10)\n`);
    expect(warnings(b).length).toBeGreaterThan(0);
  });

  it.each([
    [{ hole: 0 }, 'has no hole to go into'],
    [{ hole: 3.4 }, 'too narrow'],
    [{ hole: 4.8 }, 'too wide'],
    [{ depth: 4 }, 'is longer than its hole is deep'],
    [{ depth: 5.8 }, 'no room under it'],
    [{ x: 17 }, 'less than 1.6 mm of wall'],
    [{ x: 18.5 }, 'nothing to hold on to'],
  ])('%o: the insert %s', async (o, what) => {
    const b = await buildProgram(engine, box(o));
    expect(warnings(b)).toEqual([expect.stringMatching(/^INSERT_HOLE /)]);
    expect(warnings(b)[0]).toContain(what);
  });
});

it('an insert that was turned with its part is looked at where it is now', async () => {
  const turned = (o: Parameters<typeof box>[0]) => buildProgram(engine, `${box(o)}t1 = rotate(block, about: X, angle: 30 deg)\nt2 = rotate(brass, about: X, angle: 30 deg)\n`);
  expect(warnings(await turned({}))).toEqual([]);
  expect(warnings(await turned({ hole: 4.8 }))).toEqual([expect.stringContaining('nothing to hold on to')]);
});
