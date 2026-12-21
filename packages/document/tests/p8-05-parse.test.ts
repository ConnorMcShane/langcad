// P8-05: DXF and SVG files read into sketch entities. The readers are pure, so these tests read checked-in fixtures and inline
// text, and check the curves, the units, what was skipped (never dropped silently), and the refusals in words.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { kindProblems } from '../src/schema/kinds';
import type { SketchEntity, SketchFeature } from '../src/schema/types';
import type { Curve2D } from '../src/import2d/curves';
import { MAX_SKETCH_IMPORT_BYTES, parseSketchFile, reportOf, sketchFeatureFromImport, type ParsedSketchFile } from '../src/import2d';
import { parseTransform, readPath, readSvg, SvgError } from '../src/import2d/svg';
import { parseXml, XmlError } from '../src/import2d/xml';
import { readDxf, DxfError } from '../src/import2d/dxf';
import { sha256HexBytes } from '../src/core/sha256';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'import2d', name)));
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** The parsed file, or a failure that the test says is wrong. */
function parsed(name: string, bytes: Uint8Array): ParsedSketchFile {
  const r = parseSketchFile(name, bytes);
  if (!r.ok) throw new Error(`expected ${name} to import, got ${r.code}: ${r.message}`);
  return r.parsed;
}

/** DXF text with the given $INSUNITS (or none), and the given ENTITIES pairs. */
function dxfWith(insunits: number | null, entities: string): string {
  const header = insunits === null ? '' : `  9\n$INSUNITS\n 70\n${insunits}\n`;
  return `  0\nSECTION\n  2\nHEADER\n${header}  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n${entities}  0\nENDSEC\n  0\nEOF\n`;
}

const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);

describe('P8-05 DXF: the units come from $INSUNITS', () => {
  it('millimetres are read as they are (plate.dxf, INSUNITS 4)', () => {
    const p = parsed('plate.dxf', fixture('plate.dxf'));
    expect(p.format).toBe('dxf');
    expect(p.units).toBe('mm');
    expect(p.notes[0]).toMatch(/declares its units as millimetres/);
  });

  it('inches are converted to millimetres, and the file records inches (inches-with-skipped.dxf, INSUNITS 1)', () => {
    const p = parsed('inches-with-skipped.dxf', fixture('inches-with-skipped.dxf'));
    expect(p.units).toBe('in');
    const lines = p.curves.filter((c): c is Extract<Curve2D, { kind: 'line' }> => c.kind === 'line');
    expect(lines).toHaveLength(2);
    near(lines[0]!.b[0], 25.4);
    near(lines[0]!.b[1], 0);
    near(lines[1]!.b[0], 25.4);
    near(lines[1]!.b[1], 25.4);
    expect(p.notes[0]).toMatch(/inches/);
  });

  it('a file with no declared units is taken as millimetres, and the result says so', () => {
    const p = parsed('no-units.dxf', fixture('no-units.dxf'));
    expect(p.units).toBe('mm');
    expect(p.notes[0]).toBe('The DXF file does not declare its units, so its coordinates are taken as millimetres.');
  });

  it('unitless (INSUNITS 0) is taken as millimetres too', () => {
    const r = readDxf(dxfWith(0, '  0\nLINE\n  8\n0\n 10\n0\n 20\n0\n 11\n5\n 21\n0\n'));
    expect(r.units).toBe('mm');
    expect(r.unitsDeclared).toBe(false);
  });

  it('a unit this build does not hold (feet) is refused in words, not converted by guess', () => {
    const r = parseSketchFile('feet.dxf', text(dxfWith(2, '  0\nLINE\n  8\n0\n 10\n0\n 20\n0\n 11\n1\n 21\n0\n')));
    expect(r).toMatchObject({ ok: false, code: 'UNREADABLE' });
    if (!r.ok) expect(r.message).toMatch(/declares its units as feet/);
  });

  it('a binary DXF is refused with a sentence that says what to do', () => {
    const r = parseSketchFile('binary.dxf', text('AutoCAD Binary DXF\r\n\x1a\x00'));
    expect(r).toMatchObject({ ok: false, code: 'UNREADABLE' });
    if (!r.ok) expect(r.message).toMatch(/binary DXF file.*Save it as an ASCII DXF/);
  });

  it('text that is not a drawing is refused, and the line is named', () => {
    expect(readDxfOrMessage('hello\nworld\n')).toMatch(/line 1 should be a group code/);
  });
});

function readDxfOrMessage(s: string): string {
  try {
    readDxf(s);
    return 'no error';
  } catch (err) {
    if (err instanceof DxfError) return err.message;
    throw err;
  }
}

describe('P8-05 DXF: the entities that are read', () => {
  it('a closed polyline is a closed loop: each corner is shared by exactly two of its lines', () => {
    const p = parsed('plate.dxf', fixture('plate.dxf'));
    const sketch = sketchFeatureFromImport('s', p, { sha256: 'a'.repeat(64), bytes: 1 });
    const pointsOf = new Map<string, number>();
    const lines = sketch.entities.filter((e): e is Extract<SketchEntity, { kind: 'line' }> => e.kind === 'line');
    const outline = lines.slice(0, 4);
    for (const l of outline) {
      pointsOf.set(l.start, (pointsOf.get(l.start) ?? 0) + 1);
      pointsOf.set(l.end, (pointsOf.get(l.end) ?? 0) + 1);
    }
    expect(pointsOf.size).toBe(4);
    for (const count of pointsOf.values()) expect(count).toBe(2);
  });

  it('a circle, an arc and a bulged segment are read; a bulge is an arc of the right centre and radius', () => {
    const p = parsed('plate.dxf', fixture('plate.dxf'));
    const circles = p.curves.filter((c) => c.kind === 'circle');
    expect(circles).toEqual([{ kind: 'circle', center: [20, 10], radius: 4 }]);
    const arcs = p.curves.filter((c) => c.kind === 'arc');
    expect(arcs).toHaveLength(2);
    const arc = arcs.find((a) => a.kind === 'arc' && Math.abs(a.center[0] - 60) < 1e-9)!;
    expect(arc).toMatchObject({ kind: 'arc', center: [60, 10], radius: 5 });
    if (arc.kind === 'arc') {
      near(arc.start[0], 65);
      near(arc.start[1], 10);
      near(arc.end[0], 60);
      near(arc.end[1], 15);
    }
    const semicircle = arcs.find((a) => a.kind === 'arc' && Math.abs(a.center[0] - 55) < 1e-9)!;
    expect(semicircle).toMatchObject({ kind: 'arc', center: [55, 0], radius: 5, start: [50, 0], end: [60, 0] });
  });

  it('an R12 polyline that starts where an arc ends shares that point, so the two curves meet', () => {
    const p = parsed('plate.dxf', fixture('plate.dxf'));
    const sketch = sketchFeatureFromImport('s', p, { sha256: 'a'.repeat(64), bytes: 1 });
    const arc = sketch.entities.find((e): e is Extract<SketchEntity, { kind: 'arc' }> => e.kind === 'arc' && near2(sketchPoint(sketch, e.start), [50, 0]));
    expect(arc).toBeDefined();
    const endId = arc!.end;
    expect(near2(sketchPoint(sketch, endId), [60, 0])).toBe(true);
    const meeting = sketch.entities.filter((e) => e.kind === 'line' && (e.start === endId || e.end === endId));
    expect(meeting).toHaveLength(1);
  });

  it('a spline, an ellipse and a text are skipped, counted by kind, and never dropped silently', () => {
    const p = parsed('inches-with-skipped.dxf', fixture('inches-with-skipped.dxf'));
    expect(p.skipped).toEqual([
      { what: 'ellipse', count: 1 },
      { what: 'spline', count: 1 },
      { what: 'text', count: 1 },
    ]);
    expect(reportOf(p)).toMatchObject({ lines: 2, arcs: 0, circles: 0, skipped: p.skipped });
  });

  it('an entity on another plane is skipped and counted', () => {
    const r = readDxf(dxfWith(4, '  0\nCIRCLE\n  8\n0\n 10\n0\n 20\n0\n 40\n3\n230\n-1\n  0\nLINE\n  8\n0\n 10\n0\n 20\n0\n 11\n1\n 21\n0\n'));
    expect(r.skipped.get('entity on a plane other than the XY plane')).toBe(1);
    expect(r.curves).toHaveLength(1);
  });

  it('a Z value is ignored, and the result says so', () => {
    const r = readDxf(dxfWith(4, '  0\nLINE\n  8\n0\n 10\n0\n 20\n0\n 30\n5\n 11\n1\n 21\n0\n'));
    expect(r.curves).toHaveLength(1);
    expect(r.notes.join(' ')).toMatch(/Z value, which was ignored/);
  });

  it('a polyline in a mesh is skipped and counted', () => {
    const r = readDxf(dxfWith(4, '  0\nPOLYLINE\n  8\n0\n 66\n1\n 70\n64\n  0\nVERTEX\n  8\n0\n 10\n0\n 20\n0\n  0\nSEQEND\n'));
    expect(r.skipped.get('polyface or polygon mesh')).toBe(1);
  });
});

describe('P8-05 SVG: the drawing is read in user units, taken as millimetres', () => {
  it('lines, polygons, circles, paths and a rounded rectangle are read; a transform moves a circle', () => {
    const p = parsed('plate.svg', fixture('plate.svg'));
    expect(p.format).toBe('svg');
    expect(p.units).toBe('mm');
    expect(p.notes[0]).toMatch(/one user unit is one millimetre/);
    const circles = p.curves.filter((c) => c.kind === 'circle');
    expect(circles).toEqual([{ kind: 'circle', center: [60, 10], radius: 5 }]);
    const hasLine = (a: [number, number], b: [number, number]) =>
      p.curves.some((c) => c.kind === 'line' && ((near2(c.a, a) && near2(c.b, b)) || (near2(c.a, b) && near2(c.b, a))));
    expect(hasLine([60, 0], [60, 20])).toBe(true);
    expect(hasLine([0, 30], [10, 30])).toBe(true);
    expect(hasLine([70, 20], [80, 20])).toBe(true);
    expect(hasLine([80, 20], [80, 30])).toBe(true);
    expect(hasLine([80, 30], [50, 20])).toBe(true);
  });

  it('elements this import does not read are skipped and counted; defs and the stretched circle are named', () => {
    const p = parsed('plate.svg', fixture('plate.svg'));
    const count = (what: string) => p.skipped.find((s) => s.what === what)?.count;
    expect(count('ellipse')).toBe(1);
    expect(count('text')).toBe(1);
    expect(count('copied symbol (use)')).toBe(1);
    expect(count('ellipse (a circle under a stretch)')).toBe(1);
    expect(p.skipped.find((s) => s.what === 'symbol element')).toBeUndefined();
  });

  it('circular arcs and rounded corners stay arcs; only the Bezier curve is approximated, and the result says how many', () => {
    const p = parsed('plate.svg', fixture('plate.svg'));
    expect(p.notes.join(' ')).toMatch(/Approximated by straight segments: 1 arc, curve or rounded corner\./);
    expect(p.curves.filter((c) => c.kind === 'arc')).toHaveLength(5);
  });

  it('a stretched arc is not a circle, so it is sampled and counted as approximated', () => {
    const r = readSvg('<svg><g transform="scale(2 1)"><path d="M0 0 A5 5 0 0 1 10 0"/></g></svg>');
    expect(r.curves.filter((c) => c.kind === 'arc')).toHaveLength(0);
    expect(r.notes.join(' ')).toMatch(/Approximated by straight segments: 1 arc/);
  });

  it('a reflected arc runs counter-clockwise in sketch coordinates from its start to its end', () => {
    const r = readSvg('<svg><g transform="scale(-1 1)"><path d="M10 0 A10 10 0 0 1 -10 0"/></g></svg>');
    const arc = r.curves.find((c) => c.kind === 'arc');
    expect(arc).toBeDefined();
    if (arc?.kind !== 'arc') return;
    expect(arc.center[0]).toBeCloseTo(0, 9);
    expect(arc.center[1]).toBeCloseTo(0, 9);
    expect(arc.radius).toBeCloseTo(10, 9);
    // The path's arc passes through (0, 10) and the reflection leaves that point in place, so counter-clockwise
    // from (10, 0) the arc passes (0, 10) and ends at (-10, 0).
    expect(arc.start[0]).toBeCloseTo(10, 9);
    expect(arc.end[0]).toBeCloseTo(-10, 9);
  });

  it('a path that cannot be read past some point keeps what came before, and says so', () => {
    const r = readSvg('<svg><path d="M 0 0 L 10 0 L 10 x"/><line x1="0" y1="5" x2="5" y2="5"/></svg>');
    expect(r.curves.filter((c) => c.kind === 'line')).toHaveLength(2);
    expect(r.notes.join(' ')).toMatch(/1 path was cut short/);
  });

  it('a transform with a skew is not followed: the element is skipped and counted', () => {
    const r = readSvg('<svg><g transform="skewX(10)"><line x1="0" y1="0" x2="5" y2="0"/></g></svg>');
    expect(r.curves).toHaveLength(0);
    expect(r.skipped.get('element with a transform this reader does not follow (skew)')).toBe(1);
  });

  it('a file that is not well-formed XML, or whose root is not svg, is refused in words', () => {
    const bad = parseSketchFile('bad.svg', text('<svg><g></svg>'));
    expect(bad).toMatchObject({ ok: false, code: 'UNREADABLE' });
    if (!bad.ok) expect(bad.message).toMatch(/bad\.svg is not a readable SVG file/);
    const html = parseSketchFile('page.svg', text('<html><line/></html>'));
    if (!html.ok) expect(html.message).toMatch(/the root element is <html>, not <svg>/);
    expect(() => parseXml('<a x="1>')).toThrow(XmlError);
    expect(() => readSvg('<html/>')).toThrow(SvgError);
  });
});

describe('P8-05 path and transform readers', () => {
  it('parses implicit repeats, relative commands and compact arc flags', () => {
    const r = readPath('m0 0 10 0 0 10z');
    expect(r.cut).toBe(false);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]!.pts).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
    expect(r.lines[0]!.closed).toBe(true);
    const arc = readPath('M0 0a5 5 0 1120 0');
    expect(arc.cut).toBe(false);
    expect(arc.approximated).toBe(0);
    expect(arc.arcs).toHaveLength(1);
  });

  it('composes transforms in the order written', () => {
    expect(parseTransform('translate(10 20) scale(2)')).toEqual([2, 0, 0, 2, 10, 20]);
    expect(parseTransform('')).toEqual([1, 0, 0, 1, 0, 0]);
    expect(parseTransform('skewY(5)')).toBeUndefined();
    // A quarter turn about (10, 0): the centre stays put, and (11, 0) moves to (10, 1).
    const [a, b, c, d, e, f] = parseTransform('rotate(90 10 0)')!;
    const apply = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];
    near(apply(10, 0)[0]!, 10);
    near(apply(10, 0)[1]!, 0);
    near(apply(11, 0)[0]!, 10);
    near(apply(11, 0)[1]!, 1);
  });
});

describe('P8-05 the size cap, empty files and nothing to import', () => {
  it('a file over 5 MB is refused with a plain sentence, before it is read', () => {
    const r = parseSketchFile('huge.dxf', new Uint8Array(MAX_SKETCH_IMPORT_BYTES + 1));
    expect(r).toMatchObject({ ok: false, code: 'TOO_LARGE' });
    if (!r.ok) expect(r.message).toBe('huge.dxf is over the 5.00 MB limit for a DXF or SVG file. It is 5.00 MB.');
  });

  it('a file of exactly 5 MB is still read', () => {
    const head = '<svg xmlns="http://www.w3.org/2000/svg"><!--';
    const tail = '--><line x1="0" y1="0" x2="10" y2="0"/></svg>';
    const padding = MAX_SKETCH_IMPORT_BYTES - head.length - tail.length;
    const bytes = text(head + 'x'.repeat(padding) + tail);
    expect(bytes.byteLength).toBe(MAX_SKETCH_IMPORT_BYTES);
    expect(parseSketchFile('edge.svg', bytes).ok).toBe(true);
  });

  it('an empty file, a file of another format, and a folder path are handled', () => {
    expect(parseSketchFile('empty.svg', new Uint8Array(0))).toMatchObject({ ok: false, code: 'EMPTY' });
    const wrong = parseSketchFile('part.step', text('ISO-10303'));
    expect(wrong).toMatchObject({ ok: false, code: 'UNSUPPORTED_FORMAT' });
    if (!wrong.ok) expect(wrong.message).toMatch(/Use a DXF \(\.dxf\) or SVG \(\.svg\) file/);
    const folder = parseSketchFile('C:\\Users\\me\\plate.svg', fixture('plate.svg'));
    expect(folder.ok && folder.parsed.fileName).toBe('plate.svg');
  });

  it('a file with nothing this build reads says what it holds', () => {
    const r = parseSketchFile('words.svg', text('<svg><text x="0" y="5">Label</text></svg>'));
    expect(r).toMatchObject({ ok: false, code: 'NOTHING_TO_IMPORT' });
    if (!r.ok) expect(r.message).toBe('words.svg has no lines, arcs or circles that this build reads. It holds 1 text, which this build does not read.');
  });

  it('more curves than one sketch imports are refused with the count', () => {
    const lines = Array.from({ length: 10001 }, (_, i) => `<line x1="${i}" y1="0" x2="${i}" y2="1"/>`).join('');
    const r = parseSketchFile('many.svg', text(`<svg>${lines}</svg>`));
    expect(r).toMatchObject({ ok: false, code: 'TOO_MANY_CURVES' });
    if (!r.ok) expect(r.message).toMatch(/has 10001 lines, arcs and circles. A sketch imports up to 10000/);
  });
});

describe('P8-05 the sketch an import makes', () => {
  it('holds the curves as entities, the file as a blob reference, and passes the document rules', () => {
    const p = parsed('plate.svg', fixture('plate.svg'));
    const bytes = fixture('plate.svg');
    const sha256 = sha256HexBytes(bytes);
    const sketch = sketchFeatureFromImport('sk1', p, { sha256, bytes: bytes.byteLength });
    expect(sketch).toMatchObject({
      id: 'sk1',
      name: 'plate.svg',
      kind: 'sketch',
      plane: { kind: 'origin', plane: 'XY' },
      constraints: [],
      importedFrom: { fileName: 'plate.svg', format: 'svg', units: 'mm', sha256, bytes: bytes.byteLength, storage: 'blob' },
    });
    expect(sketch.entities.some((e) => e.kind === 'circle')).toBe(true);
    expect(kindProblems(sketch as SketchFeature)).toEqual([]);
  });

  it('the points of a line are points of the sketch, and each line names existing points', () => {
    const p = parsed('plate.dxf', fixture('plate.dxf'));
    const sketch = sketchFeatureFromImport('sk2', p, { sha256: 'b'.repeat(64), bytes: 10 });
    const ids = new Set(sketch.entities.map((e) => e.id));
    for (const e of sketch.entities) {
      if (e.kind === 'line') expect([ids.has(e.start), ids.has(e.end)]).toEqual([true, true]);
      if (e.kind === 'circle' || e.kind === 'arc') expect(ids.has(e.center)).toBe(true);
    }
  });
});

function sketchPoint(sketch: SketchFeature, id: string): [number, number] | undefined {
  const e = sketch.entities.find((x) => x.id === id);
  return e && e.kind === 'point' ? [e.x, e.y] : undefined;
}

function near2(a: readonly number[] | [number, number] | undefined, b: readonly number[]): boolean {
  return !!a && Math.abs(a[0]! - b[0]!) < 1e-6 && Math.abs(a[1]! - b[1]!) < 1e-6;
}
