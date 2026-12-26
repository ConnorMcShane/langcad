// Designing for 3D printing: parts without play, the best way up, and the rule book that the assistant and the user guide share.
import { readFileSync } from 'node:fs';
import { FITS, INSERT_ROOM, isoMetricHole, THREADED_INSERTS } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, PRINT_TOPICS, printingPage, printingRules, type Built } from '../src/index';
import { CadWorkbench } from '../src/workbench';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
const wayUp = (b: Built): string[] => b.report.print.filter((c) => c.name === 'way up').map((c) => c.text);

const pinned = (hole: string, plane = 'XY', extra = ''): string => `model("A")
s = sketch(on: ${plane}) {
  r = rect(center: (0, 0), size: (40, 40))
  h = circle(center: (0, 0), diameter: ${hole})
}
plate = extrude(s, distance: 10 mm)
p = sketch(on: ${plane}) { c = circle(center: (0, 0), diameter: 8 mm) }
pin = extrude(p, distance: 30 mm)
${extra}`;

describe('holes near an edge', () => {
  const plate = (x: string, plane = 'XY', more = ''): string => `model("A")\ns = sketch(on: ${plane}) {\n  r = rect(center: (0, 0), size: (40, 40))\n  h = circle(center: (${x}, 0), diameter: 4 mm)\n${more}}\nplate = extrude(s, distance: 6 mm)\n`;
  it.each(['XY', 'XZ', 'YZ'])('a wall of half a millimetre is a warning, on %s', async (plane) => {
    const b = await buildProgram(engine, plate('17.5 mm', plane));
    expect(codes(b)).toEqual(['THIN_WALL']);
    expect(b.report.diagnostics[0]!.message).toMatch(/hole of 4 mm at .* only about 0\.5 mm in 'plate'$/);
  });

  it('a wall of two printed lines is not, nor is a hole that is open at the side', async () => {
    expect(codes(await buildProgram(engine, plate('17.2 mm')))).toEqual([]);
    expect(codes(await buildProgram(engine, plate('19 mm')))).toEqual([]);
  });

  it('two holes with next to nothing between them are named once', async () => {
    const b = await buildProgram(engine, plate('0 mm', 'XY', '  k = circle(center: (4.4 mm, 0), diameter: 4 mm)\n'));
    expect(codes(b)).toEqual(['THIN_WALL']);
    expect(b.report.diagnostics[0]!.message).toMatch(/0\.4 mm in 'plate', and 1 more hole does so$/);
  });
});

describe('parts without play', () => {
  it.each(['XY', 'XZ', 'YZ'])('a pin in a hole of its own size is a warning, on %s', async (plane) => {
    const b = await buildProgram(engine, pinned('8 mm', plane));
    const d = b.report.diagnostics.find((x) => x.code === 'NO_PLAY');
    expect(d?.message).toContain("'pin' is 8 mm across, and so is the hole in 'plate'");
    expect(d?.hint).toContain('8 mm + tight');
  });

  it('every fit is enough, and two holes or two pins in line are no pin in a hole', async () => {
    for (const fit of Object.keys(FITS)) expect(codes(await buildProgram(engine, pinned(`8 mm + ${fit}`)))).not.toContain('NO_PLAY');
    const plates = `model("A")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (40, 40))
  h = circle(center: (0, 0), diameter: 8)
}
low = extrude(s, distance: 10 mm)
high = move(low, by: (0, 0, 10 mm), copy: true)
`;
    expect(codes(await buildProgram(engine, plates))).not.toContain('NO_PLAY');
  });
});

describe('the best way up', () => {
  const table = `model("Table")
leg_sketch = sketch(on: XY) { r = rect(center: (0, 0), size: (10, 10)) }
leg = extrude(leg_sketch, distance: 20 mm)
top_plane = plane(XY, offset: 20 mm)
top_sketch = sketch(on: top_plane) { r = rect(center: (0, 0), size: (40, 40)) }
top = extrude(top_sketch, distance: 5 mm, join: leg)
`;
  it('is upside down for a table, and says what it saves', async () => {
    const b = await buildProgram(engine, table);
    expect(b.report.ok).toBe(true);
    expect(wayUp(b)).toEqual(['for printing, lay upside down: leg (overhang 1500 mm2 as drawn, 0 mm2 this way). Tell the person, and leave them in the program as they are']);
  });
  it('says nothing of a part that is well as it is, and looks at each part of an assembly', async () => {
    expect(wayUp(await buildProgram(engine, pinned('8 mm + sliding')))).toEqual([]);
    const two = await buildProgram(engine, `${table}box_sketch = sketch(on: XY) { r = rect(center: (60, 0), size: (20, 20)) }\nbox = extrude(box_sketch, distance: 10 mm)\n`);
    expect(wayUp(two)[0]).toContain('lay upside down: leg (');
    expect(wayUp(two)[0]).not.toContain('box');
  });
  it('lays a wheel flat, and does not stand a thin axle on its end', async () => {
    const round = (d: number, long: number): string => `model("A")\ns = sketch(on: XZ) { c = circle(center: (0, 0), diameter: ${d}) }\nround = extrude(s, distance: ${long} mm)\n`;
    expect(wayUp(await buildProgram(engine, round(40, 10)))[0]).toMatch(/\([+-]Y\) up: round/);
    expect(wayUp(await buildProgram(engine, round(6, 80)))).toEqual([]);
  });
});

describe('the rule book', () => {
  it('gives the same numbers as the app uses', () => {
    const all = printingRules();
    expect(all).toContain(`${FITS.tight} mm (\`tight\`) to press in, ${FITS.sliding} (\`sliding\`) to move, ${FITS.loose} (\`loose\`) to drop in`);
    for (const size of ['M3', 'M4', 'M5']) expect(all).toContain(`${isoMetricHole(size)!.clearance.normal} mm for ${size}`);
    expect(all).toContain(`M3 takes ${THREADED_INSERTS.M3!.hole} mm. Leave ${INSERT_ROOM.wall} mm`);
  });
  it('is the page of the user guide', () => {
    expect(readFileSync(new URL('../../../apps/web/src/guide/content/pages/19-designing-for-printing.md', import.meta.url), 'utf8')).toBe(printingPage(19));
  });
  it('is read by the assistant by topic', async () => {
    let source = '';
    const bench = new CadWorkbench({ engine, source: () => source, apply: (s: string) => { source = s; } } as unknown as ConstructorParameters<typeof CadWorkbench>[0]);
    const ask = async (name: string): Promise<string> => (await bench.run('printing_guide', { name }, false)).content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    const two = await ask('fits, way-up');
    expect(two).toContain('PARTS THAT GO INTO EACH OTHER');
    expect(two).toContain('weakest between its layers');
    expect(two).not.toContain('OVERHANGS AND BRIDGES');
    expect((await ask('all')).match(/^[A-Z ,]+$/gm)).toHaveLength(PRINT_TOPICS.length);
  });
});
