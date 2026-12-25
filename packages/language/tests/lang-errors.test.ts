// Errors are written for whoever wrote the program, a person or a model: what is wrong, where, and what to write instead. The cases
// here are mistakes that a small local model really made.
import { describe, expect, it } from 'vitest';
import { compileProgram } from '../src/lang/compile';

const inSketch = (line: string) => `model("P")\ns = sketch(on: XY) {\n  ${line}\n}\nb = extrude(s, distance: 5 mm)\n`;
const first = (source: string) => {
  const d = compileProgram(source).diagnostics[0];
  return d ? { code: d.code, severity: d.severity, at: source.slice(d.span.start, d.span.end), help: `${d.message} ${d.hint ?? ''}` } : null;
};

describe('errors that say what to write', () => {
  it('a hole placed by numbers is told to use sketch points', () => {
    const e = first(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}h = hole(at: (2, 3), diameter: 3 mm, through: true, body: b)\n`);
    expect(e).toMatchObject({ code: 'EXPECTED_POINT', at: '(2, 3)' });
    expect(e!.help).toMatch(/point\(\(10, 5\)\).*hole\(spots/);
  });

  it('a single row may have no spacing across it, and two rows may not', () => {
    const row = (count: string, spacing: string) => inSketch(`g = grid(circle(diameter: 3 mm), center: (0, 0), count: ${count}, spacing: ${spacing})\n  r = rect(center: (0, 0), size: (90, 90))`);
    expect(compileProgram(row('(1, 2)', '(0, 50 mm)')).diagnostics).toEqual([]);
    expect(compileProgram(row('(2, 1)', '(50 mm, 0)')).diagnostics).toEqual([]);
    expect(first(row('(2, 2)', '(50 mm, 0)'))).toMatchObject({ code: 'NOT_POSITIVE', at: '0' });
  });

  it('a face or an edge can have a name, and means the same as written in place', () => {
    const part = inSketch('r = rect(center: (0, 0), size: (20, 10))');
    const named = compileProgram(`${part}lid = b.top\nwall = b.side(r_right)\nrim = edge(lid, wall)\nposts = [edge(b.side(r_top), wall), rim]\nf = fillet(posts, radius: 1 mm)\nm = sketch(on: lid) {\n  p = point((0, 0))\n}\n`);
    const inPlace = compileProgram(`${part}f = fillet([edge(b.side(r_top), b.side(r_right)), edge(b.top, b.side(r_right))], radius: 1 mm)\nm = sketch(on: b.top) {\n  p = point((0, 0))\n}\n`);
    expect(named.diagnostics).toEqual([]);
    expect(named.document.features).toEqual(inPlace.document.features);
  });

  it('a mistake in a named edge is reported once, where it is written', () => {
    const source = `${inSketch('r = rect(center: (0, 0), size: (20, 10))')}e = edge(b.top, b.side(r_1))\nf = fillet(e, radius: 1 mm)\n`;
    expect(first(source)).toMatchObject({ code: 'UNKNOWN_NAME', at: 'r_1' });
    expect(compileProgram(source).diagnostics).toHaveLength(1);
  });

  it('a name for a selection cannot be used twice', () => {
    expect(first(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}t = b.top\nt = b.bottom\n`)).toMatchObject({ code: 'DUPLICATE_NAME', at: 't' });
  });

  it('a size without the word param is a param', () => {
    const c = compileProgram('model("P")\nwidth = 20 mm\nhalf = width / 2\nsame = width\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (width, half))\n}\nb = extrude(s, distance: same)\n');
    expect(c.diagnostics).toEqual([]);
    expect(c.document.parameters.map((p) => [p.name, p.expr])).toEqual([['width', '20 mm'], ['half', 'width / 2'], ['same', 'width']]);
  });

  it('join and cut of two bodies mean union and subtract', () => {
    const two = `${inSketch('r = rect(center: (0, 0), size: (20, 10))')}c = extrude(s, distance: 9 mm)\n`;
    const of = (line: string) => compileProgram(`${two}${line}\n`).document.features.at(-1);
    expect(of('d = join(b, c)')).toEqual(of('d = union(b, c)'));
    expect(of('d = fuse([b, c])')).toEqual(of('d = union(b, c)'));
    expect(of('d = cut(b, c)')).toEqual(of('d = subtract(b, c)'));
    expect(first(`${two}d = cut(s, distance: 2 mm)\n`)!.help).toMatch(/extrude\(\.\.\., cut: body\)/);
  });

  it('joining what is one body already is a warning, and the name still works', () => {
    const c = compileProgram(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}c = extrude(s, distance: 9 mm, join: b)\nall = union(b, c)\nf = fillet(edges(all, parallel: Z), radius: 1 mm)\n`);
    expect(c.ok).toBe(true);
    expect(c.diagnostics.map((d) => d.code)).toEqual(['ALREADY_JOINED']);
    expect(c.document.features.at(-1)).toMatchObject({ kind: 'fillet', target: 'b' });
  });

  it('two settings where one is allowed: the error names the two', () => {
    const e = first(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}c = extrude(s, distance: 5 mm, to: XY)\n`);
    expect(e).toMatchObject({ code: 'ONE_METHOD' });
    expect(e!.help).toMatch(/distance and to/);
  });

  it('a step can have a second name, also in front of a dot', () => {
    const part = inSketch('r = rect(center: (0, 0), size: (20, 10))');
    const c = compileProgram(`${part}body = b\nagain = body\nlid = again.top\nf = fillet(edges(body, parallel: Z), radius: 1 mm)\ng = chamfer(edges(again.top), distance: 1 mm)\nm = sketch(on: lid) {\n  p = point((0, 0))\n}\n`);
    const plain = compileProgram(`${part}f = fillet(edges(b, parallel: Z), radius: 1 mm)\ng = chamfer(edges(b.top), distance: 1 mm)\nm = sketch(on: b.top) {\n  p = point((0, 0))\n}\n`);
    expect(c.diagnostics).toEqual([]);
    expect(c.document.features).toEqual(plain.document.features);
  });

  it('giving a body its own name again is a warning, not an error', () => {
    const c = compileProgram(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}f = fillet(edges(b, parallel: Z), radius: 1 mm)\nb = f\n`);
    expect(c.diagnostics.map((d) => [d.severity, d.code])).toEqual([['warning', 'SAME_BODY']]);
  });

  it('a name inside a sketch comes before a name for a face', () => {
    const c = compileProgram(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}rim = b.top\nm = sketch(on: rim) {\n  rim = line((0, 0), (5, 0))\n  horizontal(rim)\n}\n`);
    expect(c.diagnostics).toEqual([]);
  });

  it('a step can be called floor, and floor(x) is still a sum', () => {
    const c = compileProgram(`model("P")\nparam n = floor(5.5) * 1 mm\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (20, 10))\n}\nfloor = extrude(s, distance: n)\nw = extrude(s, distance: 9 mm, join: floor)\n`);
    expect(c.diagnostics).toEqual([]);
    expect(c.document.features.at(-1)).toMatchObject({ target: 'floor' });
  });

  it('loops, lists of places and a sketch inside a step are told what to write', () => {
    expect(first('model("P")\nfor i in range(4) {\n  x = 1\n}\n')).toMatchObject({ code: 'NO_LOOPS' });
    expect(first('model("P")\nspots = [(1, 2), (3, 4)]\n')!.help).toMatch(/grid\(\.\.\.\)/);
    expect(first('model("P")\nb = extrude(sketch(on: XY) {\n  c = circle(center: (0, 0), diameter: 4 mm)\n}, distance: 5 mm)\n')!.help).toMatch(/my_sketch = sketch/);
  });

  it('a size inside a sketch is used where its name is written', () => {
    const c = compileProgram('model("P")\nparam w = 40 mm\ns = sketch(on: XY) {\n  half = w / 2\n  x = half - 5 mm\n  c = circle(center: (x, -x + 1 mm), diameter: half)\n}\nb = extrude(s, distance: 5 mm)\n');
    const plain = compileProgram('model("P")\nparam w = 40 mm\ns = sketch(on: XY) {\n  c = circle(center: (((w / 2) - 5 mm), -((w / 2) - 5 mm) + 1 mm), diameter: (w / 2))\n}\nb = extrude(s, distance: 5 mm)\n');
    expect(c.diagnostics).toEqual([]);
    expect(c.document.features).toEqual(plain.document.features);
  });

  it('a hole at a sketch of circles is told to extrude them', () => {
    const e = first(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}m = sketch(on: b.top) {\n  c = circle(center: (0, 0), diameter: 4 mm)\n}\nh = hole(m, through: true)\n`);
    expect(e).toMatchObject({ code: 'CIRCLES_NOT_POINTS' });
    expect(e!.help).toMatch(/extrude\(m, through: true, cut: BODY\)/);
    expect(compileProgram(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}m = sketch(on: b.top) {\n  c = circle(center: (0, 0), diameter: 4 mm)\n}\nh = hole(m, diameter: 4 mm, through: true)\n`).diagnostics).toEqual([]);
  });

  it('subtracting a hole that is cut already is a warning, also under the old name', () => {
    const c = compileProgram(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}m = sketch(on: b.top) {\n  p = point((0, 0))\n}\nh = hole(m, diameter: 3 mm, through: true)\nb = subtract(b, h)\npart = subtract(b, h)\nf = fillet(edges(part, parallel: Z), radius: 1 mm)\n`);
    expect(c.ok).toBe(true);
    expect(c.diagnostics.map((d) => d.code)).toEqual(['ALREADY_CUT', 'ALREADY_CUT']);
  });

  it('a pattern of a point is told about ring and grid', () => {
    expect(first(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}p = circular_pattern(of: point((5, 0)), about: Z, count: 4)\n`)!.help).toMatch(/ring\(point\(\)/);
  });

  it('a place on a line of its own in a sketch is told where to go', () => {
    expect(first(inSketch('p1 = (3, 4)'))!.help).toMatch(/p1 = point\(\(x, y\)\)/);
  });

  it('edges and edge are told apart', () => {
    const part = inSketch('r = rect(center: (0, 0), size: (20, 10))');
    expect(first(`${part}f = fillet(edges(b.top, b.bottom), radius: 1 mm)\n`)!.help).toMatch(/edge\(FACE_A, FACE_B\), without edges/);
    expect(first(`${part}f = fillet(edges(edge(b.top, b.side(r_right))), radius: 1 mm)\n`)!.help).toMatch(/Leave out the edges/);
  });

  it('a warning about an outline lists its corners in numbers', () => {
    expect(first(inSketch('o = path((0, 0), (10, 10), (10, 0), (0, 10))'))!.help).toContain('(0, 0) (10, 10) (10, 0) (0, 10)');
  });

  it('a setting with a typing mistake names the right one', () => {
    expect(first(inSketch('r = rect(centre: (0, 0), size: (20, 10))'))!.help).toMatch(/center/);
  });

  it.each([
    ['doubles back on a side', 'path((-30, 0), (30, 0), (30, 5), (0, 5), (0, 40), (-5, 40), (-5, 0), (-30, 0))'],
    ['crosses itself', 'path((0, 0), (10, 10), (10, 0), (0, 10))'],
    ['touches the middle of a side', 'path((0, 0), (20, 0), (20, 10), (10, 0), (0, 10))'],
  ])('an outline that %s is built with a warning', (_n, path) => {
    expect(first(inSketch(`o = ${path}`))).toMatchObject({ code: 'PATH_CROSSES', severity: 'warning' });
    const { ok, document } = compileProgram(inSketch(`o = ${path}`));
    expect(ok).toBe(true);
    expect(document?.features.map((f) => f.id)).toEqual(['s', 'b']);
  });

  it.each(['path((0, 0), (50, 0), (50, 5), (5, 5), (5, 40), (0, 40))', 'path((0, 0), (50, 0), (50, 5), (0, 5), (0, 0))', 'path((0, 0), (10, 0), (20, 0), (20, 10), (0, 10))'])('a clean outline has no warning: %s', (path) => {
    expect(first(inSketch(`o = ${path}`))).toBeNull();
  });

  it('never throws, whatever the text', () => {
    for (const s of ['', '(', 'a =', 'model(', 'x = sketch(on: XY) {', '= = =', 'a = extrude(', '"', 'param', 'a = b = c', '}}}', 'process.exit(1)', 'x = raw("{}")', '\u0000']) {
      expect(() => compileProgram(s)).not.toThrow();
    }
  });

  it('a shape of a sketch taken for a step: says which sketch it is in, and that an inner shape is a hole already', () => {
    const r = compileProgram('model("P")\ns = sketch(on: XY) {\n  o = circle(center: (0, 0), diameter: 24 mm)\n  hole = circle(center: (0, 0), diameter: 9 mm)\n}\nb = extrude(s, distance: 15 mm)\nk = extrude(hole, through: true, cut: b)\n');
    expect(r.diagnostics[0]).toMatchObject({ code: 'SHAPE_NOT_STEP' });
    expect(r.diagnostics[0]!.message).toContain("inside the sketch 's'");
    expect(r.diagnostics[0]!.hint).toMatch(/already a hole.*remove this step/);
  });

  it('a step that uses itself is not told to move above itself', () => {
    const r = compileProgram('model("P")\ns = sketch(on: XY) {\n  o = circle(center: (0, 0), diameter: 24 mm)\n}\nb = extrude(s, distance: 15 mm, cut: b)\n');
    expect(r.diagnostics[0]).toMatchObject({ code: 'USED_BEFORE', message: "'b' uses itself" });
  });

  it('a number without a unit in a sum: says which number, and what to write', () => {
    const r = compileProgram('model("P")\nparam d = 50 mm\ns = sketch(on: XY) {\n  o = circle(center: (0, d / 2 + 45 - d / 4), diameter: 24 mm)\n}\n');
    expect(r.diagnostics[0]).toMatchObject({ code: 'UNIT_MISMATCH', hint: 'Write 45 mm in place of 45. A param has its unit already.' });
  });

  it('a path with the same point twice in a row says so', () => {
    const r = compileProgram('model("P")\ns = sketch(on: XY) {\n  o = path((0, 0), (50, 0), (50, 35), (0, 35), (0, 35))\n}\n');
    expect(r.diagnostics[0]).toMatchObject({ code: 'ZERO_LENGTH' });
  });
});
