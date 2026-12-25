// The printer of the person: which parts are too large for it, and what the assistant hears.
import { afterAll, describe, expect, it } from 'vitest';
import { createHeadlessEngine } from '../src/headless';
import { aboutPrinter, buildProgram, CadWorkbench, fitsPrinter, tooLarge, type Printer } from '../src/index';

const engine = createHeadlessEngine();
afterAll(() => engine.dispose());
const MINI: Printer = { name: 'Bambu Lab A1 mini', bed: { x: 180, y: 180, z: 180 }, filament: 'pla' };
const bar = (x: number, y: number, z: number): string => `model("Bar")\ns = sketch(on: XY) { r = rect(center: (0, 0), size: (${x}, ${y})) }\nbar = extrude(s, distance: ${z} mm)\n`;
const fits = async (x: number, y: number, z: number, bed = MINI.bed): Promise<boolean> => fitsPrinter([...(await buildProgram(engine, bar(x, y, z))).meshes.values()][0]!, bed);

describe('the printer of the person', () => {
  it('a part fits when it does in some direction', async () => {
    expect(await fits(180, 180, 180)).toBe(true);
    // A long rod lies from corner to corner of the plate.
    expect(await fits(240, 10, 10)).toBe(true);
    expect(await fits(260, 10, 10)).toBe(false);
    expect(await fits(200, 200, 10)).toBe(false);
    // Laid on its side.
    expect(await fits(100, 100, 240, { x: 250, y: 210, z: 220 })).toBe(true);
  });
  it('the report names a part that is too large, and says nothing of one that fits', async () => {
    const large = await buildProgram(engine, bar(300, 200, 10));
    expect(tooLarge(large, MINI)).toMatch(/'bar' \(300 x 200 x 10 mm\) does not fit on the Bambu Lab A1 mini/);
    const small = await buildProgram(engine, bar(100, 100, 10));
    expect(tooLarge(small, MINI)).toBe('');
  });
  it('a bought part is not printed, so its size does not matter', async () => {
    const b = await buildProgram(engine, 'model("Rod")\nw = cable(from: (0, 0, 0), to: (400, 0, 0), diameter: 4 mm)\n');
    expect(b.report.ok).toBe(true);
    expect(tooLarge(b, MINI)).toBe('');
  });
  it('a part of plywood is not printed either', async () => {
    const b = await buildProgram(engine, `${bar(300, 200, 10)}look(bar, material: plywood)\n`);
    expect(b.report.ok).toBe(true);
    expect(tooLarge(b, MINI)).toBe('');
  });
  it('the assistant sees it after a build, only when a printer is known', async () => {
    const answer = async (printer?: () => Printer): Promise<string> => JSON.stringify((await new CadWorkbench({ source: () => '', build: (s) => buildProgram(engine, s), ...(printer ? { printer } : {}) }).run('write_model', { program: bar(300, 200, 10) }, false)).content);
    expect(await answer(() => MINI)).toContain('TOO LARGE TO PRINT');
    expect(await answer()).not.toContain('TOO LARGE TO PRINT');
    expect(aboutPrinter(MINI)).toMatch(/Bambu Lab A1 mini, parts up to 180 x 180 x 180 mm, with PLA\./);
    // What it is told to write is right in the language.
    const told = /`(look\(.*?\))`/.exec(aboutPrinter(MINI))![1]!;
    expect((await buildProgram(engine, bar(20, 20, 5) + told.replace('part', 'bar'))).report.ok).toBe(true);
  });
});
