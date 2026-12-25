// What helps a design to look printed: rounding that does as many edges as it can, and a word about designs of bare flat plates.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, formatReport, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const build = (source: string): Promise<Built> => buildProgram(engine, `model("A")\n${source}`);
const PLATE = 's = sketch(on: XY) {\n  outline = rect(center: (0, 0), size: (60, 40))\n  hole = circle(center: (24, 0), diameter: 10)\n}\nplate = extrude(s, distance: 12 mm)\n';

describe('rounding many edges', () => {
  it('leaves out an edge without room, rounds the others and says which stayed sharp', async () => {
    // The hole is 1 mm from the right side: a round of 3 mm fits on neither of the two, but on the others.
    const { report } = await build(`${PLATE}soft = fillet(edges(plate.top), radius: 3 mm)`);
    expect(report.ok).toBe(true);
    const sharp = report.diagnostics.filter((d) => d.code === 'EDGES_SHARP');
    expect(sharp).toHaveLength(1);
    expect(sharp[0]).toMatchObject({ severity: 'warning' });
    expect(sharp[0]!.message).toMatch(/^'soft' left 1 of 5 edges sharp/);
    expect(sharp[0]!.message).toContain("'plate'");
    const full = 60 * 40 * 12 - Math.PI * 25 * 12;
    expect(report.bodies[0]!.volume).toBeLessThan(full - 200);
  });
  it('says nothing when all have room, and stays an error when the size is wrong for most of them', async () => {
    expect((await build(`${PLATE}soft = fillet(edges(plate.top), radius: 0.4 mm)`)).report.diagnostics).toEqual([]);
    const { report } = await build(`${PLATE}soft = fillet(edges(plate.top), radius: 25 mm)`);
    expect(report.ok).toBe(false);
    expect(report.diagnostics[0]).toMatchObject({ severity: 'error', code: 'KERNEL_FAILED' });
  });
  it('one edge named by itself is made or is an error', async () => {
    const { report } = await build(`${PLATE}soft = fillet(edge(plate.top, plate.side(outline_right)), radius: 25 mm)`);
    expect(report.ok).toBe(false);
  });
});

describe('a design of bare flat plates', () => {
  const plate = (name: string, x: number, more = ''): string => `${name}_s = sketch(on: XY) { outline = rect(center: (${x}, 0), size: (20, ${20 + x / 10})${more}) }\n${name} = extrude(${name}_s, distance: 5 mm)\n`;
  const look = async (source: string): Promise<boolean> => formatReport(source, (await build(source)).report).includes('LOOK');
  it('gets a word when three parts or more are bare, also when another one is soft', async () => {
    expect(await look(plate('a', 0) + plate('b', 40) + plate('c', 80))).toBe(true);
    expect(await look(plate('a', 0) + plate('b', 40))).toBe(false);
    expect(await look(plate('a', 0) + plate('b', 40) + plate('c', 80, ', corner_radius: 4'))).toBe(false);
    expect(await look(plate('a', 0) + plate('b', 40) + plate('c', 80) + plate('d', 120, ', corner_radius: 4'))).toBe(true);
    expect(await look(`${plate('a', 0) + plate('b', 40) + plate('c', 80)}soft = chamfer(edges(c.top), distance: 1 mm)`)).toBe(false);
  });
});
