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
  expect(html.match(/<h2>[^<]*/g)).toEqual(['<h2>Step 1 of 2', '<h2>Step 2 of 2']);
  expect(html).toContain('Put the <strong>Upper</strong> on the Lower, from above.');
  expect(html).toContain('2 × M5 x 45 socket head screw, ISO 4762');
  // One picture of everything and one for each step; five kinds of part in the first, each with its number.
  const pictures = html.match(/<svg[\s\S]*?<\/svg>/g)!;
  expect(pictures).toHaveLength(3);
  expect(pictures.map((p) => p.match(/<text /g)!.length)).toEqual([5, 1, 3]);
  // Two screws, two washers and two nuts: six ways in.
  expect(pictures[2]!.match(/class="way"/g)).toHaveLength(6);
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
