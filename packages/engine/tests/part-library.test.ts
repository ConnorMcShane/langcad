// The library of bought parts in use, on the real kernel. Each part by itself is built in part-library-shapes-*.test.ts.
import { PART_LIBRARY } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, type Built } from '../src/index';
import { CadWorkbench } from '../src/workbench';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const all = Object.entries(PART_LIBRARY);
const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);

describe('the parts library', () => {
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
    // The library is too long to list: 'all' names the groups, and each group names all of its parts.
    const groups = await ask('all');
    const named = new Set<string>();
    for (const g of new Set(all.map(([, p]) => p.group))) {
      expect(groups).toContain(`${g} (`);
      // A person reads on; the assistant's own limit of what it looks up in one go is not what is tested here.
      const own = new CadWorkbench({ engine, source: () => source, apply: () => undefined } as unknown as ConstructorParameters<typeof CadWorkbench>[0]);
      const text = (await own.run('find_part', { name: g }, false)).content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
      for (const [, id] of text.matchAll(/part\("(.*?)"\)/g)) named.add(id!);
    }
    expect([...named].sort()).toEqual(all.map(([id]) => id).sort());
  });
});
