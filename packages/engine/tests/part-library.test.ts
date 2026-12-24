// The library of bought parts on the real kernel: each part is one solid of the size it says, and goes through the holes it asks for.
import { describePart, isoMetricHole, PART_LIBRARY } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, type Built } from '../src/index';
import { CadWorkbench } from '../src/workbench';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
const all = Object.entries(PART_LIBRARY);

describe('the parts library', () => {
  it.each(all)('%s goes with the holes it asks for', async (id, p) => {
    const clear = p.screws && isoMetricHole(p.screws.size)!.clearance.normal;
    const shapes = [
      ...(p.openings ?? []).map((o, i) => 'round' in o ? `o${i} = circle(center: (${o.at?.join(', ') ?? '0, 0'}), diameter: ${o.round})` : `o${i} = rect(center: (${o.at?.join(', ') ?? '0, 0'}), size: (${o.box.join(', ')}))`),
      ...(p.screws && !p.screws.back ? p.screws.at.map((at, i) => `s${i} = circle(center: (${at.join(', ')}), diameter: ${clear})`) : []),
    ];
    // A key and a board stand on the panel, the others are behind it.
    const t = Math.min(p.panel ?? 3, 3);
    const b = await buildProgram(engine, `model("A")
face = sketch(on: XY) {
  r = rect(center: (0, 0), size: (300, 300))
  ${shapes.join('\n  ')}
}
panel = extrude(face, distance: ${t} mm${p.sits === 'behind' ? '' : ', flip: true'})
bought = part("${id}", at: (0, 0, 0))
`);
    expect(codes(b)).toEqual([]);
    const f = b.report.bodies.find((x) => x.id === 'bought')!;
    expect(f.solids).toBe(1);
    const n = (x: number): string => String(Number(x.toFixed(2)) + 0);
    expect(describePart(id)).toContain(`x ${n(f.min[0]!)} to ${n(f.max[0]!)}, y ${n(f.min[1]!)} to ${n(f.max[1]!)}, ${n(-f.min[2]!)} behind at and ${n(f.max[2]!)} in front`);
    expect(p.source).toMatch(/^https:\/\//);
  });

  it('says what a part needs when it is in the panel', async () => {
    const b = await buildProgram(engine, `model("A")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 60)) }
panel = extrude(s, distance: 3 mm)
volume = part("potentiometer-16mm", at: (0, 0, 0))
`);
    expect(b.report.diagnostics.find((d) => d.code === 'PARTS_OVERLAP')?.hint).toContain('cut in the panel: round 7.5');
  });

  it('a Raspberry Pi lies on the posts of each screen, hole on hole, where the screen says', async () => {
    for (const id of ['touch-display-5', 'touch-display-7'] as const) {
      const at = /at \((.*?)\) from the place/.exec(PART_LIBRARY[id]!.note!)![1]!;
      const b = await buildProgram(engine, `model("A")\nscreen = part("${id}", at: (0, 0, 0))\npi = part("raspberry-pi-5", at: (${at}), facing: -Z, turn: 90 deg)\n`);
      expect(codes(b)).toEqual([]);
      const spots = (body: string, d: number): string[] => b.report.bodies.find((x) => x.id === body)!.round.filter((r) => r.along === 'Z' && Math.abs(r.diameter - d) < 0.01).flatMap((r) => r.at.map((p) => p.slice(0, 2).map((x) => x.toFixed(1)).join())).sort();
      const posts = spots('screen', 5);
      expect(posts).toHaveLength(4);
      expect(spots('pi', 2.7)).toEqual(posts);
    }
  });

  it('is searched by the assistant with a tool, and not in its guide', async () => {
    let source = '';
    const bench = new CadWorkbench({ engine, source: () => source, apply: (s: string) => { source = s; } } as unknown as ConstructorParameters<typeof CadWorkbench>[0]);
    const ask = async (name: string): Promise<string> => (await bench.run('find_part', { name }, false)).content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    const two = await ask('60 mm slider, Raspberry Pi 5');
    expect(two).toContain('part("fader-60mm")');
    expect(two).toContain('M2 screws, into threads of the part, at (-35.5, 0), (35.5, 0)');
    expect(two).toContain('part("raspberry-pi-5")');
    expect(await ask('servo')).toContain('motor("SG90")');
    expect(await ask('toaster')).toContain('nothing for');
    const list = await ask('all');
    for (const [id] of all) expect(list).toContain(`part("${id}")`);
  });
});
