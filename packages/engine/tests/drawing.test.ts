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

  it('says where the ends of a slot are: no flat face shows it', async () => {
    const built = await buildProgram(engine, `model("Slotted")
s = sketch(on: XY) {
  outline = rect(corner: (0, 0), size: (60, 40), corner_radius: 3 mm)
  long = slot(center: (30, 18), size: (6, 20))
}
plate = extrude(s, distance: 5 mm)
`);
    const top = inView(drawPart({ name: 'Plate', count: 1, mesh: built.meshes.get('plate')! }, 'Slotted')!, 'top');
    expect(top).toEqual(expect.arrayContaining(['11', '25', '30', '2 × R3', '4 × R3']));
    // The corners of the plate need no place of their own.
    expect(top).not.toContain('3');
    expect(top).not.toContain('37');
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

  it('writes the angle of a slope, a chamfer and a countersink, and where a slope begins and ends', async () => {
    const svg = drawPart({ name: 'Wedge', count: 1, mesh: await meshOf(`model("Wedge")
a = sketch(on: XZ) { outline = path((0, 0), (80, 0), (80, 10), (50, 10), (25, 45), (0, 45)) }
wedge = extrude(a, distance: 40 mm)
soft = chamfer(edges(wedge, parallel: Y, near: (80, -20, 10)), distance: 3 mm)
spots = sketch(on: wedge.side(outline_3)) { h = point((65, -20)) }
drill = hole(spots, diameter: 5.5 mm, through: true, countersink: (11 mm, 90 deg))
`, 'wedge') }, 'Wedge')!;
    // 35 up for 25 along is atan(35 / 25) = 54.46 degrees.
    expect(inView(svg, 'front')).toEqual(expect.arrayContaining(['54.5°', '45°', '25', '50', '77', '7']));
    expect(inView(svg, 'top')).toEqual(expect.arrayContaining(['⌀5.5', '⌀11 to ⌀5.5 × 90°']));
    expect(inView(svg, 'top')).not.toContain('54.5°');
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('counts equal angles, and leaves out the slants of a gear, saying so', async () => {
    const six = drawPart({ name: 'Six', count: 1, mesh: await meshOf('model("Six")\ns = sketch(on: XY) { p = polygon(center: (0, 0), sides: 6, diameter: 60 mm) }\nsix = extrude(s, distance: 8 mm)\n', 'six') }, 'Six')!;
    expect(inView(six, 'top').filter((t) => t.includes('°'))).toEqual(['4 × 60°']);
    const star = Array.from({ length: 24 }, (_, i) => { const [r, t] = [i % 2 ? 20 : 30, (i * Math.PI) / 12 + 0.05]; return `(${(r * Math.cos(t)).toFixed(3)}, ${(r * Math.sin(t)).toFixed(3)})`; }).join(', ');
    const many = drawPart({ name: 'Star', count: 1, mesh: await meshOf(`model("Star")\ns = sketch(on: XY) { p = path(${star}) }\nstar = extrude(s, distance: 8 mm)\n`, 'star') }, 'Star')!;
    expect(many).not.toContain('°');
    expect(many).toContain('Not every size is written here.');
  });

  it('draws the sizes and notes that were added, and says when the part changed under a size', async () => {
    const mesh = await meshOf(PLATE, 'plate');
    // From the lower left corner of the view: the two holes are at 10 and 50, 20 up.
    const sheet = (to: readonly [number, number], at: readonly [number, number] = [30, -10]) =>
      drawPart({ id: 'plate', name: 'Plate', count: 1, mesh, added: [{ index: 0, view: 'top', from: [10, 20], to, at }, { index: 1, view: 'front', to: [0, 0], at: [5, 5], text: 'Sand <this>' }] }, 'Plate')!;
    const own = (svg: string, i: number): string => svg.slice(svg.indexOf(`data-mark="${i}"`)).split('</g>')[0]!;
    expect(own(sheet([50, 20]), 0)).toContain('>40</text>');
    expect(own(sheet([50, 20]), 1)).toContain('Sand &#60;this&#62;');
    // Corner of the plate at (4, 0): across below the points, up beside them, and straight on the line between.
    expect(own(sheet([4, 0], [7, -10]), 0)).toContain('>6</text>');
    expect(own(sheet([4, 0], [-10, 10]), 0)).toContain('>20</text>');
    expect(own(sheet([4, 0], [7, 10]), 0)).toContain('>20.88</text>');
    const lost = sheet([48, 20]);
    expect(lost).toContain('class="added lost"');
    expect(own(lost, 0)).not.toContain('>38</text>');
  });
});
