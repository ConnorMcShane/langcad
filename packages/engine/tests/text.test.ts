// Text in a sketch, raised and cut: every letter is there, in its place and at its size.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProgram, printProgram, textContours } from '@cad/document';
import { buildProgram, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const label = (text: string, step: string): Promise<Built> =>
  buildProgram(engine, `model("A")\ns = sketch(on: XY) { o = rect(center: (60, 0), size: (200, 40)) }\nplate = extrude(s, distance: 5 mm)\nk = sketch(on: plate.top) { t = text("${text}", at: (0, 0), height: 10 mm) }\nletters = extrude(k, distance: 1 mm, ${step}: plate)\n`);
const PLATE = 200 * 40 * 5;
/** The area of the letters by the shoelace formula on the outlines drawn on the screen; a hole runs the other way round. */
const area = (text: string): number =>
  Math.abs(textContours({ value: text, height: 10, font: 'Helvetiker', rotation: 0 }, { x: 0, y: 0 }).reduce((sum, c) => sum + c.slice(1).reduce((a, p, i) => a + (c[i]!.x * p.y - p.x * c[i]!.y) / 2, 0), 0));

describe('text', () => {
  it('straight letters have the exact size: an l is a bar as high as a capital', async () => {
    const b = await label('l', 'join');
    expect(b.report.bodies[0]!.volume! - PLATE).toBeCloseTo((125 / 1013) * 10 * 10, 2);
  });

  it.each(['Hello World', 'CUTOFF & RES 50%', 'aegjpq 0689 @#?'])('%s, raised and engraved', async (text) => {
    const [up, down] = [await label(text, 'join'), await label(text, 'cut')];
    for (const b of [up, down]) expect(b.report.diagnostics).toEqual([]);
    const raised = up.report.bodies[0]!.volume! - PLATE;
    expect(raised / area(text)).toBeGreaterThan(0.98);
    expect(raised / area(text)).toBeLessThan(1.02);
    expect(PLATE - down.report.bodies[0]!.volume!).toBeCloseTo(raised, 1);
  });

  it('the letters stand one after the other, and turn with the text', () => {
    const xs = textContours({ value: 'll', height: 10, font: 'Helvetiker', rotation: 0 }, { x: 5, y: 0 }).map((c) => Math.min(...c.map((p) => p.x)));
    expect(xs[1]! - xs[0]!).toBeCloseTo((279 / 1013) * 10, 6);
    const ys = textContours({ value: 'll', height: 10, font: 'Helvetiker', rotation: Math.PI / 2 }, { x: 5, y: 0 }).map((c) => Math.min(...c.map((p) => p.y)));
    expect(ys[1]! - ys[0]!).toBeCloseTo((279 / 1013) * 10, 6);
  });

  it('has its middle or its end at its place', () => {
    const reach = (align?: 'center' | 'right', rotation = 0): number[] => {
      const xs = textContours({ value: 'RES', height: 4, font: 'Helvetiker', rotation, ...(align ? { align } : {}) }, { x: 7, y: 0 }).flat().map((p) => (rotation ? p.y : p.x - 7));
      return [Math.min(...xs), Math.max(...xs)];
    };
    const [from, to] = reach();
    const wide = to! - from!;
    expect(reach('center')[0]).toBeCloseTo(-wide / 2, 1);
    expect(reach('center')[1]).toBeCloseTo(wide / 2, 1);
    expect(reach('right')[1]).toBeCloseTo(0, 1);
    expect(reach('center', Math.PI / 2)[1]).toBeCloseTo(wide / 2, 1);
  });

  const panel = (text: string, how = 'cut'): string => `model("Panel")
s = sketch(on: XY) {
  o = rect(center: (0, 0), size: (80, 40))
  window = rect(center: (20, 0), size: (20, 14))
}
panel = extrude(s, distance: 3 mm)
words = sketch(on: panel.top) { t = ${text} }
letters = extrude(words, distance: 0.6 mm, ${how}: panel)
`;

  it('keeps its alignment through the history and back', () => {
    const doc = compileProgram(panel('text("ON", at: (-20, 0), height: 6 mm, align: center)')).document;
    const again = printProgram(doc);
    expect(again).toContain('align: center');
    const texts = (d: typeof doc): unknown[] => d.features.flatMap((f) => (f.kind === 'sketch' ? (f.extraEntities ?? []) : []));
    expect(texts(doc)).toMatchObject([{ kind: 'text', value: 'ON', align: 'center' }]);
    expect(texts(compileProgram(again).document)).toEqual(texts(doc));
  });

  it('is told when it runs over an edge or an opening, raised or engraved, and only then', async () => {
    const codes = async (text: string, how?: string): Promise<string[]> => (await buildProgram(engine, panel(text, how))).report.diagnostics.map((d) => d.code);
    for (const how of ['cut', 'join']) {
      expect(await codes('text("VOLUME", at: (-20, -3), height: 5 mm, align: center)', how)).toEqual([]);
      expect(await codes('text("VOLUME", at: (0, -3), height: 5 mm, align: center)', how)).toContain('TEXT_OFF_FACE');
      expect(await codes('text("VOLUME", at: (-30, -3), height: 5 mm, align: center)', how)).toContain('TEXT_OFF_FACE');
    }
  });
});
