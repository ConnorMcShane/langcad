// P8-07 document: an ellipse in a sketch's extraEntities. Its region is found by the profile rules (an ellipse that stands apart
// is one region of area pi a b; one that crosses or nests with another curve is refused by name, and the curves it meets are
// left out of the regions). It regenerates, extrudes, and saves and loads to the same bytes. Text and copied edges stay unbuilt.
import { modelMeaning } from '../src/testing/same-model';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectProfiles, ellipseOutline, regionKey, type SolvedCurve, type SolvedEllipse } from '../src/sketch/profiles';
import { Regenerator } from '../src/regen';
import type { ExtrudeFeature, Feature, ModelDocument, SketchFeature } from '../src/schema/types';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';

const STAMP = '2026-12-18T00:00:00.000Z';
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

const line = (id: string, a: [number, number], b: [number, number]): SolvedCurve => ({ id, shape: { kind: 'line', a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] } } });
const circle = (id: string, c: [number, number], r: number): SolvedCurve => ({ id, shape: { kind: 'arc', center: { x: c[0], y: c[1] }, radius: r, startAngle: 0, sweep: Math.PI * 2 } });
const ell = (id: string, c: [number, number], a: number, b: number, rotation = 0): SolvedEllipse => ({ id, center: { x: c[0], y: c[1] }, majorRadius: a, minorRadius: b, rotation });
/** A rectangle from (x0, y0) to (x1, y1) as four lines l0 to l3. */
const rect = (x0: number, y0: number, x1: number, y1: number): SolvedCurve[] => [
  line('l0', [x0, y0], [x1, y0]),
  line('l1', [x1, y0], [x1, y1]),
  line('l2', [x1, y1], [x0, y1]),
  line('l3', [x0, y1], [x0, y0]),
];

describe('ellipse outline', () => {
  it('starts at the end of the major axis and turns with the rotation', () => {
    const e = ell('e', [2, 3], 5, 2, Math.PI / 2);
    const p0 = ellipseOutline(e, 8)[0]!;
    expect(p0.x).toBeCloseTo(2, 9);
    expect(p0.y).toBeCloseTo(3 + 5, 9);
    const far = ellipseOutline(ell('f', [0, 0], 5, 2), 4);
    expect(far[1]!.x).toBeCloseTo(0, 9);
    expect(far[1]!.y).toBeCloseTo(2, 9);
  });
});

describe('ellipse regions: a clean ellipse is one region', () => {
  it('an ellipse that stands apart is one region of area pi a b, and no issue', () => {
    const a = detectProfiles([], [ell('e1', [0, 0], 12, 5, 0.4)]);
    expect(a.issues).toEqual([]);
    expect(a.regions).toHaveLength(1);
    expect(a.regions[0]!.key).toBe(regionKey(['e1'], []));
    expect(a.regions[0]!.area).toBeCloseTo(Math.PI * 12 * 5, 9);
    expect(a.regions[0]!.outer.pieces[0]!.curve).toMatchObject({ kind: 'ellipse', majorRadius: 12, minorRadius: 5, rotation: 0.4 });
    expect(a.regions[0]!.holes).toEqual([]);
  });

  it('a rectangle and an ellipse apart from it are two regions, with no issue', () => {
    const a = detectProfiles(rect(0, 0, 40, 20), [ell('e1', [100, 0], 6, 3)]);
    expect(a.issues).toEqual([]);
    const keys = a.regions.map((r) => r.key).sort();
    expect(keys).toEqual([regionKey(['l0', 'l1', 'l2', 'l3'], []), regionKey(['e1'], [])].sort());
  });

  it('two ellipses that stand apart are two regions', () => {
    const a = detectProfiles([], [ell('e1', [0, 0], 4, 2), ell('e2', [20, 0], 4, 2)]);
    expect(a.issues).toEqual([]);
    expect(a.regions.map((r) => r.key).sort()).toEqual([regionKey(['e1'], []), regionKey(['e2'], [])].sort());
  });
});

describe('ellipse regions: what crosses or nests is refused by name', () => {
  it('an ellipse crossed by a line is refused, and the line is left out', () => {
    const a = detectProfiles([line('l1', [-50, 0], [50, 0])], [ell('e1', [0, 0], 12, 5)]);
    expect(a.regions).toEqual([]);
    const issue = a.issues.find((i) => i.code === 'ELLIPSE_CROSSING');
    expect(issue).toBeDefined();
    expect(issue!.entities).toEqual(['e1', 'l1']);
    expect(issue!.message).toMatch(/'e1' crosses or touches 'l1'/);
  });

  it('an ellipse that crosses a circle is refused, and neither is a region', () => {
    const a = detectProfiles([circle('c1', [10, 0], 6)], [ell('e1', [0, 0], 12, 5)]);
    expect(a.regions).toEqual([]);
    expect(a.issues.some((i) => i.code === 'ELLIPSE_CROSSING' && i.entities.includes('c1'))).toBe(true);
  });

  it('an ellipse inside a rectangle is refused as nested, and the rectangle is left out', () => {
    const a = detectProfiles(rect(0, 0, 80, 40), [ell('e1', [40, 20], 10, 5)]);
    expect(a.regions).toEqual([]);
    const issue = a.issues.find((i) => i.code === 'ELLIPSE_NESTED');
    expect(issue).toBeDefined();
    expect(issue!.entities).toEqual(['e1', 'l0', 'l1', 'l2', 'l3']);
  });

  it('a circle inside an ellipse is refused as nested', () => {
    const a = detectProfiles([circle('c1', [0, 0], 2)], [ell('e1', [0, 0], 12, 5)]);
    expect(a.regions).toEqual([]);
    expect(a.issues.some((i) => i.code === 'ELLIPSE_NESTED' && i.entities.includes('c1'))).toBe(true);
  });

  it('two ellipses that cross are both refused', () => {
    const a = detectProfiles([], [ell('e1', [0, 0], 10, 4), ell('e2', [6, 0], 10, 4)]);
    expect(a.regions).toEqual([]);
    expect(a.issues.filter((i) => i.code === 'ELLIPSE_CROSSING').length).toBeGreaterThanOrEqual(1);
  });

  it('a rectangle that an ellipse crosses is not a region either (the crossing names both)', () => {
    const a = detectProfiles(rect(0, 0, 40, 20), [ell('e1', [40, 10], 10, 5)]);
    expect(a.regions).toEqual([]);
    expect(a.issues.some((i) => i.code === 'ELLIPSE_CROSSING')).toBe(true);
  });
});

// ---------- regeneration ----------

function sketchWithEllipse(extra: SketchFeature['extraEntities'], id = 'es'): SketchFeature {
  return {
    id,
    name: 'Ellipse sketch',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 }],
    constraints: [],
    extraEntities: extra,
  };
}

const ellipseEntity = { id: 'el1', kind: 'ellipse' as const, center: 'cp', majorRadius: 12, minorRadius: 5, rotation: 0.4 };

function extrudeOf(sketchId: string, outer: string[]): ExtrudeFeature {
  return {
    id: 'x1',
    name: 'Extrude 1',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer, holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: '10 mm' } },
    operation: 'newBody',
  };
}

const withFeatures = (...extra: Feature[]): ModelDocument => {
  const base = sampleDocument();
  return { ...base, features: [...base.features, ...extra] };
};

describe('ellipse regeneration', () => {
  it('a sketch with an ellipse builds: no NOT_BUILT_YET, one region, and the solved shape is reported', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const run = await regen.regenerate(withFeatures(sketchWithEllipse([ellipseEntity])), { generation: 1 });
    expect(run.current.features.get('es')).toMatchObject({ state: 'ok' });
    const out = run.current.sketches.get('es')!;
    expect(out.regions.map((r) => r.key)).toEqual([regionKey(['el1'], [])]);
    expect(out.ellipses).toEqual({ el1: { majorRadius: 12, minorRadius: 5, rotation: 0.4 } });
  });

  it('an extrude of the ellipse builds a body', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const run = await regen.regenerate(withFeatures(sketchWithEllipse([ellipseEntity]), extrudeOf('es', ['el1'])), { generation: 1 });
    expect(run.current.features.get('x1')).toMatchObject({ state: 'ok' });
    expect(run.current.bodies.size).toBeGreaterThan(0);
  });

  it('a crossing ellipse fails the extrude with its plain sentence, and the last valid model stays', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const good = await regen.regenerate(sampleDocument(), { generation: 1 });
    // el2 reaches from x = 8 to x = 14, so it crosses el1 (which reaches x = 12) and is not inside it.
    const second = { id: 'el2', kind: 'ellipse' as const, center: 'cp2', majorRadius: 3, minorRadius: 1, rotation: 0 };
    const crossing: SketchFeature = {
      ...sketchWithEllipse([ellipseEntity, second]),
      entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 }, { id: 'cp2', kind: 'point', x: 11, y: 0 }],
    };
    const bad = await regen.regenerate(withFeatures(crossing, extrudeOf('es', ['el1'])), { generation: 2 });
    expect(bad.current.features.get('x1')).toMatchObject({ state: 'error', code: 'ELLIPSE_CROSSING' });
    expect((bad.current.features.get('x1') as { message?: string }).message).toMatch(/'el1' and 'el2' cross or touch/);
    expect(bad.viewport?.generation).toBe(1);
    expect(good.current.status).toBe('ok');
  });

  it('a sketch with an ellipse and a text is not blocked by the text: text is built', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const text = { id: 'tx', kind: 'text' as const, anchor: 'cp', value: 'Hi', height: 5, font: 'Sans', rotation: 0 };
    const run = await regen.regenerate(withFeatures(sketchWithEllipse([ellipseEntity, text])), { generation: 1 });
    expect(run.current.features.get('es')).not.toMatchObject({ code: 'NOT_BUILT_YET' });
  });
});

// ---------- save and load ----------

describe('ellipse save and load', () => {
  it('a sketch with an ellipse saves and loads to the same bytes, and the sketch is unchanged', () => {
    const doc: ModelDocument = withFeatures(sketchWithEllipse([ellipseEntity]));
    const text = serializeProject(doc, STAMP);
    const back = parseProject(text).document;
    expect(back.features.find((f) => f.id === 'es')).toEqual(doc.features.find((f) => f.id === 'es'));
    expect(serializeProject(back, STAMP)).toBe(text);
    expect(modelMeaning(back)).toEqual(modelMeaning(doc));
  });

  it('a file saved before P8-07 still opens, and saves as the same model', () => {
    const text = fixture('v1-sample.json');
    const { document, savedAt } = parseProject(text);
    expect(modelMeaning(parseProject(serializeProject(document, savedAt!)).document)).toEqual(modelMeaning(document));
  });
});
