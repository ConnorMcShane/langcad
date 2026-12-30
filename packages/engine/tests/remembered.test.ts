// What was measured of parts that did not change is remembered. The answers must be those of a build from nothing, and only what has to
// do with the changed part may be measured again.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, formatReport, Solid, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';
import { once } from '../src/once';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

/** An arm on a pin that turns towards a post, and a lid on the base. The post is as far away as asked. */
const toy = (post: number, lid = 3): string => `model("A")
base_s = sketch(on: XY) { r = rect(center: (0, 0), size: (120, 60)) }
base = extrude(base_s, distance: 5 mm)
arm_p = plane(XY, offset: 6 mm)
arm_s = sketch(on: arm_p) { r = rect(corner: (-5, -5), size: (50, 10)) }
arm = extrude(arm_s, distance: 5 mm)
post_s = sketch(on: arm_p) { r = rect(center: (${post}, 25), size: (6, 6)) }
post = extrude(post_s, distance: 10 mm)
lid_p = plane(XY, offset: -10 mm)
lid_s = sketch(on: lid_p) { r = rect(center: (0, 0), size: (20, 20)) }
lid = extrude(lid_s, distance: ${lid} mm)
turn = hinge(arm, on: base, axis: Z, at: (0, 0, 0), from: 0 deg, to: 170 deg)
`;
const plain = (_: string, v: unknown): unknown => (v instanceof Map || v instanceof Set ? [...v] : v);
const told = (source: string, b: Built): string => JSON.stringify(b.report, plain) + formatReport(source, b.report);

describe('what is remembered from build to build', () => {
  it('gives the same report as a build from nothing, also when parts change and change back', async () => {
    const versions = [toy(10), toy(-20), toy(10, 9), toy(90), toy(10)];
    const seen: string[] = [];
    for (const v of versions) seen.push(told(v, await buildProgram(engine, v)));
    for (const [i, v] of versions.entries()) {
      const other = createHeadlessEngine();
      expect(seen[i], `version ${i}`).toBe(told(v, await buildProgram(other, v)));
      await other.dispose();
    }
    // The post stands in the way of the arm, and far away it does not.
    expect(seen[0]).toContain('PARTS_COLLIDE');
    expect(seen[3]).not.toContain('PARTS_COLLIDE');
  });

  it('keeps the mesh and the shape of a part that no change touched', async () => {
    const [a, b] = [await buildProgram(engine, toy(12)), await buildProgram(engine, toy(14))];
    expect(b.meshes.get('arm')).toBe(a.meshes.get('arm'));
    expect(b.meshes.get('post')).not.toBe(a.meshes.get('post'));
    expect(Solid.ofMesh(b.meshes.get('arm')!)).toBe(Solid.ofMesh(a.meshes.get('arm')!));
  });

  it('asks each question once for the same two shapes, in the same order', () => {
    const [a, b] = [1, 2].map((x) => new Solid(Float64Array.of(0, 0, 0, x, 0, 0, 0, x, 0))) as [Solid, Solid];
    let asked = 0;
    const ask = (p: Solid, q: Solid, key: string): number | null => once(p, q, key, () => (++asked > 100 ? 0 : null));
    // An answer of nothing is an answer too.
    expect([ask(a, b, 'x'), ask(a, b, 'x')]).toEqual([null, null]);
    expect(asked).toBe(1);
    ask(b, a, 'x');
    ask(a, b, 'y');
    expect(asked).toBe(3);
  });
});
