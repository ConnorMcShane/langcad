import { afterAll, describe, expect, it } from 'vitest';
import { buildProgram, drawingsPage, drawPart, measuresOf } from '../src';
import { createHeadlessEngine } from '../src/headless';

const engine = createHeadlessEngine();
afterAll(() => engine.dispose());

const PLATE = `model("Plate")
base = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (60, 40), corner_radius: 4)
  a = circle(center: (-20, 0), diameter: 6)
  b = circle(center: (20, 0), diameter: 6)
}
plate = extrude(base, distance: 10 mm)
pocket_sketch = sketch(on: plate.top) { pocket = circle(center: (0, 0), diameter: 16) }
pocket = extrude(pocket_sketch, distance: 4 mm, cut: plate)
`;

const meshOf = async (source: string, id: string) => {
  const b = await buildProgram(engine, source);
  expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return b.meshes.get(id)!;
};
/** The words on the sheet within one view. */
const inView = (svg: string, view: string): string[] => [...svg.slice(svg.indexOf(`<g data-view="${view}"`)).split('</g>')[0]!.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]!);

describe('a drawing with sizes', () => {
  it('reads holes, corners and levels from the finished shape', async () => {
    const m = measuresOf(await meshOf(PLATE, 'plate'))!;
    const near = (r: number, kind: string) => m.rounds.filter((x) => x.kind === kind && Math.abs(x.radius - r) < 0.01);
    expect(near(3, 'hole')).toHaveLength(2);
    expect(near(3, 'hole').every((r) => r.through && r.axis === 2)).toBe(true);
    expect(near(8, 'hole')).toHaveLength(1);
    expect(near(8, 'hole')[0]).toMatchObject({ through: false });
    expect(near(4, 'corner')).toHaveLength(4);
    expect(m.levels[2]).toEqual([0, 6, 10]);
  });

  it('writes them in the view where they are round, with places from the corner', async () => {
    const svg = drawPart({ name: 'Plate <1>', count: 2, mesh: await meshOf(PLATE, 'plate') }, 'Plate')!;
    const top = inView(svg, 'top');
    expect(top).toEqual(expect.arrayContaining(['2 × ⌀6', '⌀16, 4 deep', '4 × R4', '10', '30', '50', '60']));
    expect(inView(svg, 'front')).toEqual(expect.arrayContaining(['0', '6', '10', '60']));
    expect(svg).toContain('60 × 40 × 10');
    expect(svg).toContain('Part, 2 needed');
    // A name cannot bring in markup.
    expect(svg).not.toContain('Plate <1>');
    expect(svg.replace(/aria-label="[^"]*"/g, '')).not.toMatch(/NaN|undefined|Infinity/);
    const page = drawingsPage('Plate', [svg, svg]);
    expect(page.match(/<svg /g)).toHaveLength(2);
    expect(page).not.toMatch(/<script|https?:\/\/(?!www\.w3\.org)/);
  });

  it('a round part has its true size, and what is behind is dashed', async () => {
    const wheel = await meshOf(`model("Wheel")
s = sketch(on: XZ) {
  rim = circle(center: (0, 0), diameter: 36)
  bore = circle(center: (0, 0), diameter: 6)
}
wheel = extrude(s, distance: 8 mm)
`, 'wheel');
    const m = measuresOf(wheel)!;
    expect(m.max[0] - m.min[0]).toBeCloseTo(36, 3);
    expect(m.max[2] - m.min[2]).toBeCloseTo(36, 3);
    const svg = drawPart({ name: 'Wheel', count: 1, mesh: wheel }, 'Wheel')!;
    expect(inView(svg, 'front')).toEqual(expect.arrayContaining(['⌀36', '⌀6', '18']));
    // From the top the bore is hidden, and the rim is drawn although a round side has no edge there.
    const seenTop = svg.slice(svg.indexOf('data-view="top"')).match(/class="hidden" d="([^"]*)"\/><path class="seen" d="([^"]*)"/)!;
    expect(seenTop[1]).not.toBe('');
    expect(seenTop[2]).not.toBe('');
  });
});
