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

  it('a key cap goes on the cross of a key switch: a bought one, and one printed to what the switch says', async () => {
    const b = await buildProgram(engine, `model("A")
key = part("key-switch-mx", at: (0, 0, 0))
bought = part("keycap-1u", at: (0, 0, 4.6))
other = part("key-switch-mx", at: (19.05, 0, 0))
rim = plane(XY, offset: 4.6 mm)
low = plane(XY, offset: 6.7 mm)
s1 = sketch(on: rim) { r = rect(center: (19.05, 0), size: (18, 18)) }
cap = extrude(s1, distance: 8 mm)
s2 = sketch(on: rim) { r = rect(center: (19.05, 0), size: (16.4, 16.4)) }
room = extrude(s2, distance: 6 mm, cut: cap)
s3 = sketch(on: low) { r = rect(center: (19.05, 0), size: (5.6, 7.2)) }
post = extrude(s3, distance: 4.5 mm, join: cap)
s4 = sketch(on: low) { r = rect(center: (19.05, 0), size: (4.2, 1.3)) }
slit1 = extrude(s4, distance: 3.8 mm, cut: cap)
s5 = sketch(on: low) { r = rect(center: (19.05, 0), size: (1.5, 4.2)) }
slit2 = extrude(s5, distance: 3.8 mm, cut: cap)
`);
    expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(b.report.bodies).toHaveLength(4);
    expect(codes(b)).not.toContain('PARTS_OVERLAP');
  }, 60_000);

  it('a propeller goes on the shaft of its motor, and a bearing with a flange in its hole', async () => {
    const b = await buildProgram(engine, `model("A")
drive = motor("BL-2810", at: (0, 0, 0))
prop = part("propeller-7x3.5x3", at: (0, 0, 22.55))
lock = nut("M5", at: (0, 0, 29.55))
s = sketch(on: XY) { r = rect(center: (200, 0), size: (40, 40)) }
plate = extrude(s, distance: 6 mm)
s2 = sketch(on: XY) { c = circle(center: (200, 0), diameter: 22 mm) }
seat = extrude(s2, distance: 6 mm, cut: plate)
turning = bearing("F608", at: (200, 0, 6))
`);
    expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(codes(b)).not.toContain('PARTS_OVERLAP');
    expect(b.report.bodies).toHaveLength(5);
  }, 60_000);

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

  it('says how far to move when a Pi and a screen are in each other, and that is enough', async () => {
    const build = (at: string) => buildProgram(engine, `model("A")\nscreen = part("touch-display-5", turn: 90 deg, at: (0, 0, 40 mm))\npi = part("raspberry-pi-5", at: (${at}))\n`);
    const told = (await build('0, 0, 14 mm')).report.diagnostics.find((d) => d.code === 'PARTS_OVERLAP')!;
    expect(told.hint).toMatch(/^Both are bought, so neither can be cut: move one\./);
    expect(told.hint).not.toContain('cut what it needs');
    const [, by, sign, axis] = /'pi' ([\d.]+) mm towards (-?)([XYZ])/.exec(told.hint!)!;
    const step = Number(by) * (sign ? -1 : 1);
    const place = [0, 0, 14].map((x, k) => `${x + ('XYZ'[k] === axis ? step : 0)} mm`).join(', ');
    expect((await build(place)).report.diagnostics.filter((d) => d.code === 'PARTS_OVERLAP')).toEqual([]);
    // It is the shortest: a good deal less is not enough.
    const short = [0, 0, 14].map((x, k) => `${x + ('XYZ'[k] === axis ? step * 0.7 : 0)} mm`).join(', ');
    expect((await build(short)).report.diagnostics.map((d) => d.code)).toContain('PARTS_OVERLAP');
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
