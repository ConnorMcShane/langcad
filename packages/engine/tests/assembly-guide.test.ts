// The assembly guide, on the real kernel: the steps, what each one needs, and that the page is whole and safe.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { assemblyGuide, buildProgram, guideSteps, partHints, type GuideInput } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

async function inputOf(source: string): Promise<GuideInput & { readonly fit: Parameters<typeof guideSteps>[0] }> {
  const b = await buildProgram(engine, source);
  expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { title: b.compiled.document.name, bodies: b.meshes, names: new Map(b.report.bodies.map((x) => [x.id, x.name])), hints: partHints(b.compiled.document, b.mechanism, b.result!.paramValues), parts: b.report.parts, drives: b.mechanism.drives, fit: b.report.fit };
}
const example = (name: string): string => readFileSync(new URL(`../examples/${name}.cad`, import.meta.url), 'utf8');

it('a screw, its washer and its nut are one step, after the parts they hold', async () => {
  const input = await inputOf(example('bolted-clamp'));
  expect(guideSteps(input.fit, input.hints).map((s) => s.fits.length)).toEqual([1, 3]);
  const html = await assemblyGuide(input);
  expect(html.match(/<h2>[^<]*/g)).toEqual(['<h2>To buy', '<h2>To make', '<h2>Tools', '<h2>All parts', '<h2>Step 1 of 2', '<h2>Step 2 of 2']);
  expect(html).toContain('Put the <strong>Upper</strong> on the Lower, from above.');
  expect(html).toContain('2 × M5 x 45 socket head screw, ISO 4762');
  // What to get, each with its picture, and what to hold in the hand for it.
  const list = (get: string): string => html.split(`data-list="${get}"`)[1]!.split('</section>')[0]!;
  expect([...list('buy').matchAll(/<strong>(\d+) ×<\/strong> ([^<]+)/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['2 M5 x 45 socket head screw, ISO 4762', '2 M5 washer, ISO 7089', '2 M5 nut, ISO 4032']);
  expect(list('buy').match(/<svg /g)).toHaveLength(3);
  expect(list('make').match(/<svg /g)).toHaveLength(2);
  expect([...list('tools').matchAll(/<li>([^<]+)/g)].map((m) => m[1])).toEqual(['4 mm hex key', '8 mm spanner']);
  // The finished thing, the parts one by one, all of them apart, and one picture for each step; five kinds of part, each with its number.
  const pictures = html.match(/<svg[\s\S]*?<\/svg>/g)!;
  expect(pictures).toHaveLength(9);
  expect(pictures.map((p) => p.match(/<text /g)?.length ?? 0)).toEqual([0, 0, 0, 0, 0, 0, 5, 1, 3]);
  // Two screws, two washers and two nuts: six ways in.
  expect(pictures[8]!.match(/class="way"/g)).toHaveLength(6);
  // The letters of a picture can spell anything.
  expect(/<script|NaN|undefined/.exec(html.replace(/base64,[^"]*/g, ''))?.[0]).toBeUndefined();
});

it('a name cannot put anything else in the page, and joints are named at the end', async () => {
  const input = await inputOf(example('hinged-box'));
  const html = await assemblyGuide({ ...input, title: '<img src=x onerror=alert(1)>' });
  expect(html).not.toContain('<img');
  expect(html).toContain('Check that it moves');
  expect(html).toMatch(/Lid hinge turns from -110° to 0°/);
});

it('a part that is hidden from all sides is drawn through the others, with its number', async () => {
  // A box that is closed but for a small hole below, and a wire inside.
  const html = await assemblyGuide(await inputOf(`model("Closed")
case_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (60, 60)) }
case = extrude(case_sketch, distance: 50 mm)
room_floor = plane(XY, offset: 4 mm)
room_sketch = sketch(on: room_floor) { outline = rect(center: (0, 0), size: (50, 50)) }
room = extrude(room_sketch, distance: 42 mm, cut: case)
hole_sketch = sketch(on: XY) { round = circle(center: (0, 0), diameter: 6 mm) }
hole = extrude(hole_sketch, distance: 4 mm, cut: case)
wire = cable(from: (-15, 0, 25), to: (15, 0, 25), diameter: 2 mm)
`));
  const step = html.split('<h2>Step 1 of 1')[1]!;
  expect(step.match(/<svg[\s\S]*?<\/svg>/)![0].match(/<text /g)).toHaveLength(1);
});
