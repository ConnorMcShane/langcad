// ADR-019: the program text is the source of the model. An edit in the app rewrites only its own statement, undo and redo bring the
// text back with the model, a wrong program changes nothing, and the file holds the text.
import { describe, expect, it } from 'vitest';
import { compileProgram } from '../src/lang/compile';
import { withMark, withoutMark } from '../src/lang/sheet';
import { withLook } from '../src/lang/look';
import { withExploded, withoutExploded } from '../src/lang/exploded';
import { reconcile } from '../src/lang/reconcile';
import { parseProject } from '../src/persistence/envelope';
import { addFeature, setSuppressed } from '../src/edit/commands';
import { DocumentStore, ProgramError } from '../src/store/document-store';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { setParamExpr } from '../src/testing/fixtures';
import type { Feature } from '../src/schema/types';

const SOURCE = `model("Plate")

# The width the customer asked for.
param width = 40 mm
param thick = 6 mm

base = sketch(on: XY) {
  # centred, so the part stays symmetric
  outline = rect(center: (0, 0), size: (width, 20))
}
plate = extrude(base, distance: thick) # the plate
soft = fillet(edges(plate.top), radius: 1 mm)
`;

const open = () => new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document: compileProgram(SOURCE).document, source: SOURCE });

describe('the text follows the model', () => {
  it('a new store has the text it was opened with', () => {
    expect(open().source).toBe(SOURCE);
  });

  it('a parameter changed in the app changes one line and keeps every comment', async () => {
    const store = open();
    await store.apply('width', 'user', (d) => setParamExpr(d, d.parameters[0]!.id, '55 mm'));
    expect(store.source).toBe(SOURCE.replace('width = 40 mm', 'width = 55 mm'));
  });

  it('a step suppressed in the app changes only its own statement', async () => {
    const store = open();
    await store.apply('off', 'user', (d) => setSuppressed(d, 'soft', true));
    const lines = store.source.split('\n');
    expect(lines.slice(0, 11)).toEqual(SOURCE.split('\n').slice(0, 11));
    expect(compileProgram(store.source).document.features.at(-1)).toMatchObject({ id: 'soft', suppressed: true });
  });

  it('a step added in the app is added to the text', async () => {
    const store = open();
    const step = { id: 'm1', name: 'Move 1', kind: 'move', suppressed: false, target: 'plate', offset: { x: { expr: '5 mm' }, y: { expr: '0 mm' }, z: { expr: '0 mm' } }, copy: false } as unknown as Feature;
    await store.apply('move', 'user', (d) => addFeature(d, step));
    expect(store.source.startsWith(SOURCE.trimEnd())).toBe(true);
    expect(store.source).toMatch(/\nm1 .*= move\(/);
  });
});

describe('the model follows the text', () => {
  it('an edited program is one undo step, and undo and redo bring back the exact text', async () => {
    const store = open();
    const next = SOURCE.replace('thick = 6 mm', 'thick = 9 mm').replace('customer', 'client');
    await store.setSource('Edit the program', 'user', next);
    expect(store.document.parameters[1]).toMatchObject({ name: 'thick', expr: '9 mm' });
    expect(store.source).toBe(next);
    await store.undo();
    expect(store.source).toBe(SOURCE);
    expect(store.canUndo).toBe(false);
    await store.redo();
    expect(store.source).toBe(next);
  });

  it('a program with an error is refused with its place, and changes nothing', async () => {
    const store = open();
    const before = store.document;
    const bad = SOURCE.replace('distance: thick', 'distance: thik');
    await expect(store.setSource('Edit', 'ai', bad)).rejects.toThrow(ProgramError);
    const diag = compileProgram(bad).diagnostics[0]!;
    expect(bad.slice(diag.span.start, diag.span.end)).toBe('thik');
    expect(`${diag.message} ${diag.hint ?? ''}`).toMatch(/thick/);
    expect(store.document).toBe(before);
    expect(store.source).toBe(SOURCE);
  });

  it('a changed comment is kept, and is not an undo step', async () => {
    const store = open();
    await store.setSource('Edit', 'user', SOURCE.replace('customer', 'client'));
    expect(store.source).toContain('client');
    expect(store.canUndo).toBe(false);
  });
});

describe('the exploded view by hand', () => {
  const TWO = `${SOURCE}turn = hinge(plate, axis: Z, at: (0, 0, 0), to: 90 deg)\n`;

  it('a place is added, changed and forgotten, and nothing else in the text moves', () => {
    const once = withExploded(TWO, 'plate', [0, 0, 40.4]);
    expect(once).toBe(`${TWO}explode(plate, by: (0, 0, 40 mm))\n`);
    expect(compileProgram(once).diagnostics).toEqual([]);
    expect(compileProgram(once).exploded.get('plate')?.by).toEqual([0, 0, 40]);
    const twice = withExploded(`${once}# the end\n`, 'plate', [-12, 0, 0]);
    expect(twice).toBe(`${TWO}explode(plate, by: (-12 mm, 0, 0))\n# the end\n`);
    expect(withoutExploded(twice)).toBe(`${TWO}# the end\n`);
    expect(withoutExploded(TWO)).toBe(TWO);
  });

  it('is an undo step, as a changed joint is, and stays when something else changes', async () => {
    const store = new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document: compileProgram(TWO).document, source: TWO });
    const wide = TWO.replace('to: 90 deg', 'to: 120 deg');
    await store.setSource('Edit', 'user', wide);
    await store.setSource('Pull', 'user', withExploded(wide, 'plate', [0, 0, 40]));
    await store.apply('width', 'user', (d) => setParamExpr(d, d.parameters[0]!.id, '55 mm'));
    expect(store.source).toContain('explode(plate, by: (0, 0, 40 mm))');
    await store.undo();
    await store.undo();
    expect(store.source).toBe(wide);
    await store.undo();
    expect(store.source).toBe(TWO);
    expect(store.canUndo).toBe(false);
    await store.redo();
    expect(store.source).toBe(wide);
  });

  it('says what is wrong with a line', () => {
    const code = (l: string): string[] => compileProgram(`${SOURCE}${l}\n`).diagnostics.map((d) => d.code);
    expect(code('explode(plate, by: 40 mm)')).toEqual(['EXPECTED_POINT']);
    expect(code('explode(lid, by: (0, 0, 1))')).toEqual(['UNKNOWN_NAME']);
    expect(code('explode(plate, by: (0, 0, 1))\nexplode(plate, by: (0, 0, 2))')).toEqual(['DUPLICATE_NAME']);
  });
});

describe('names for faces and edges', () => {
  const NAMED = 'model("P")\nwidth = 20 mm\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (width, 10 mm))\n}\nb = extrude(s, distance: 5 mm)\n# the corner people touch\nrim = edge(b.top, b.side(r_right))\nf = fillet(rim, radius: 1 mm)\n';

  it('stay in the text when something else changes', () => {
    const { document } = compileProgram(NAMED);
    const next = { ...document, features: document.features.map((f) => (f.id === 'b' ? { ...f, suppressed: true } : f)) };
    const text = reconcile(NAMED, next);
    expect(text).toContain('# the corner people touch\nrim = edge(b.top, b.side(r_right))\nf = fillet(rim, radius: 1 mm)');
    expect(text).toContain('width = 20 mm');
    expect(compileProgram(text).document.features).toEqual(next.features);
  });

  it('go away with the step they need, and nothing is left with an error', () => {
    const { document } = compileProgram(NAMED);
    const next = { ...document, features: document.features.filter((f) => f.id === 's'), bodies: [] };
    const again = compileProgram(reconcile(NAMED, next));
    expect(again.ok).toBe(true);
    expect(again.document.features.map((f) => f.id)).toEqual(['s']);
  });
});

describe('the file', () => {
  it('holds the text and nothing that repeats it, and opens with its comments', async () => {
    const store = open();
    const file = store.serialize('2026-12-23T00:00:00.000Z');
    expect(JSON.parse(file)).toMatchObject({ formatVersion: 3, source: SOURCE });
    expect(JSON.parse(file)).not.toHaveProperty('document');
    expect(parseProject(file).source).toBe(SOURCE);
    const other = open();
    await other.load(file);
    expect(other.source).toBe(SOURCE);
  });
});

describe('the look of a part', () => {
  const look = (s: string, ...l: Parameters<typeof withLook> extends [unknown, ...infer R] ? R : never): string => withLook(s, ...l);

  it('is written, changed and taken away, and nothing else in the text moves', () => {
    const once = look(SOURCE, 'plate', { material: 'petg', color: '#ea7f2e' });
    expect(once).toBe(`${SOURCE}look(plate, material: petg, color: orange)\n`);
    expect(compileProgram(once).diagnostics).toEqual([]);
    expect(compileProgram(once).looks.get('plate')).toMatchObject({ material: 'petg', color: '#ea7f2e' });
    const twice = look(`${once}# the end\n`, 'plate', { color: '#123abc' });
    expect(twice).toBe(`${SOURCE}look(plate, color: "#123abc")\n# the end\n`);
    expect(look(twice, 'plate', {})).toBe(`${SOURCE}# the end\n`);
    expect(look(SOURCE, 'plate', {})).toBe(SOURCE);
  });

  it('stays when something else changes', async () => {
    const source = `${SOURCE}look(plate, material: steel)\n`;
    const store = new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document: compileProgram(source).document, source });
    await store.apply('width', 'user', (d) => setParamExpr(d, d.parameters[0]!.id, '55 mm'));
    expect(store.source).toContain('55 mm');
    expect(store.source).toContain('look(plate, material: steel)');
  });

  it('says what is wrong with a line', () => {
    const code = (l: string): string[] => compileProgram(`${SOURCE}${l}\n`).diagnostics.map((d) => d.code);
    expect(code('look(plate)')).toEqual(['MISSING_SETTING']);
    expect(code('look(plate, material: cheese)')).toEqual(['BAD_WORD']);
    expect(code('look(plate, color: "#12")')).toEqual(['BAD_WORD']);
    expect(code('look(plate, color: red)\nlook(plate, color: blue)')).toEqual(['DUPLICATE_NAME']);
  });
});

describe('sizes and notes on a drawing', () => {
  it('are written, changed and taken out by their place among them', () => {
    const one = withMark(SOURCE, { body: 'plate', view: 'top', from: [0, 0], to: [10.004, 0], at: [5, -8] });
    expect(one).toBe(`${SOURCE}drawing_size(plate, view: top, from: (0, 0), to: (10, 0), at: (5, -8))\n`);
    const two = withMark(one, { body: 'plate', view: 'front', to: [1, 2], at: [3, 4], text: 'Say "no"' });
    expect(compileProgram(two).diagnostics).toEqual([]);
    expect(compileProgram(two).sheet).toMatchObject([{ from: [0, 0], to: [10, 0] }, { view: 'front', at: [3, 4], text: 'Say "no"' }]);
    const moved = withMark(two, { body: 'plate', view: 'top', from: [0, 0], to: [10, 0], at: [5, 20] }, 0);
    expect(compileProgram(moved).sheet.map((m) => m.at)).toEqual([[5, 20], [3, 4]]);
    expect(withoutMark(withoutMark(moved, 1), 0)).toBe(SOURCE);
  });
});
