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

  it('an edge on a line of its own is told where it belongs', () => {
    const e = first(`${inSketch('r = rect(center: (0, 0), size: (20, 10))')}e = edge(b.top, b.side(r_1))\n`);
    expect(e).toMatchObject({ code: 'UNKNOWN_STEP', at: 'edge' });
    expect(e!.help).toMatch(/fillet\(edge\(/);
  });

  it('a place or a sum on a line of its own in a sketch is told where to go', () => {
    expect(first(inSketch('p1 = (3, 4)'))!.help).toMatch(/p1 = point\(\(x, y\)\)/);
    expect(first(inSketch('half = 10 mm / 2'))!.help).toMatch(/as a param/);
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
});
