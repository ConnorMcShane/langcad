import { describe, expect, it } from 'vitest';
import { textContours, type ModelDocument, type SketchFeature, type TopoRef } from '@cad/document';
import { envFromValues, type BuildContext } from './feature-forms';
import { buildText, defaultTextDraft, flatOfPick, sizeOnFace, wordsFor, type Flat, type TextDraft } from './text-forms';

type V3 = readonly [number, number, number];
const doc = { features: [], parameters: [] } as unknown as ModelDocument;
const faceRef = (centroid: V3, axis: V3, geom = 'plane'): TopoRef => ({ featureId: 'box', type: 'face', key: 'f', cardinality: 'one', fingerprint: { type: 'face', geom, centroid, axis } });
const ctxOf = (ref: TopoRef): BuildContext => ({ doc, featureId: 't', env: envFromValues(doc, new Map() as never), refOf: () => ref });
const pick = { bodyId: 'box', index: 0, key: 'f' };
/** A mesh with one face: a rectangle from its corners. */
const meshOf = (corners: readonly V3[]) => ({ positions: new Float32Array(corners.flat()), indices: new Uint32Array([0, 1, 2, 0, 2, 3]), faces: [{ firstTriangle: 0, triangleCount: 2 }] }) as unknown as Parameters<typeof flatOfPick>[2];

const TOP = faceRef([30, 10, 5], [0, 0, 1]);
const flat = flatOfPick(pick, ctxOf(TOP), meshOf([[0, 0, 5], [60, 0, 5], [60, 20, 5], [0, 20, 5]])) as Flat;
const draft = (p: Partial<TextDraft> = {}): TextDraft => ({ ...defaultTextDraft('Text 1'), words: 'HELLO', ...p });
/** The box round the letters, in the sketch. */
const inkIn = (d: TextDraft, on: Flat, ctx: BuildContext) => {
  const s = wordsFor(d, on, ctx)[0] as SketchFeature;
  const at = s.entities[0] as { x: number; y: number };
  const all = textContours(s.extraEntities![0] as never, at).flat();
  const [xs, ys] = [all.map((p) => p.x), all.map((p) => p.y)];
  return { left: Math.min(...xs), right: Math.max(...xs), low: Math.min(...ys), high: Math.max(...ys) };
};

describe('words on a face', () => {
  it('lie in the middle of the face, inside it, however long they are and however they are turned', () => {
    for (const words of ['HELLO', 'gyp', 'I', 'A long name for a small lid']) for (const turn of ['0 deg', '90 deg', '30 deg', '180 deg']) {
      const box = inkIn(draft({ words, turn }), flat, ctxOf(TOP));
      // The outline of slanted letters is not the same on both sides, so its middle may lie a little beside that of the words.
      const off = turn === '30 deg' ? 1 : 0.1;
      expect(Math.abs((box.left + box.right) / 2 - 30), `${words} ${turn}`).toBeLessThan(off);
      expect(Math.abs((box.low + box.high) / 2 - 10), `${words} ${turn}`).toBeLessThan(off);
      expect(box.left).toBeGreaterThan(0);
      expect(box.right).toBeLessThan(60);
      expect(box.low).toBeGreaterThan(0);
      expect(box.high).toBeLessThan(20);
    }
  });

  it('take the height that is given, and move as far as is asked', () => {
    const [box, moved] = [inkIn(draft({ height: '5 mm' }), flat, ctxOf(TOP)), inkIn(draft({ height: '5 mm', right: '4 mm', up: '-3 mm' }), flat, ctxOf(TOP))];
    expect(box.high - box.low).toBeGreaterThan(4.9);
    expect(box.high - box.low).toBeLessThan(5.4);
    expect(moved.left - box.left).toBeCloseTo(4, 3);
    expect(moved.low - box.low).toBeCloseTo(-3, 3);
  });

  it('are not made very large on a large face', () => {
    expect(sizeOnFace(draft({ words: 'A' }), { ...flat, wide: 900, high: 900 }, ctxOf(TOP).env)).toBe(20);
  });

  it('stand out of the face or go into it, every letter with its holes', () => {
    const up = buildText(draft({ words: 'BO' }), flat, ctxOf(TOP));
    const into = buildText(draft({ words: 'BO', how: 'cut', depth: '0.6 mm' }), flat, ctxOf(TOP));
    expect(up.ok && up.feature).toMatchObject({ id: 't', operation: 'join', target: 'box', direction: { flip: false }, extent: { distance: { expr: '1 mm' } } });
    expect(into.ok && into.feature).toMatchObject({ operation: 'cut', direction: { flip: true }, extent: { distance: { expr: '0.6 mm' } } });
    expect(up.ok && up.feature.profiles.map((p) => p.holes.length)).toEqual([2, 1]);
  });

  it('fits a wall by its width and its height as it is looked at', () => {
    const front = faceRef([30, 0, 20], [0, -1, 0]);
    const wall = flatOfPick(pick, ctxOf(front), meshOf([[0, 0, 0], [60, 0, 0], [60, 0, 40], [0, 0, 40]]))!;
    expect([wall.wide, wall.high]).toEqual([60, 40]);
    expect(wall.middle.x).toBeCloseTo(30);
    expect(wall.middle.y).toBeCloseTo(20);
  });

  it('says what is missing', () => {
    const ctx = ctxOf(TOP);
    const wrong = (d: TextDraft, on: Flat | null | undefined) => { const r = buildText(d, on, ctx); return r.ok ? {} : r.errors; };
    expect(wrong(draft(), undefined).faces).toMatch(/Click the flat face/);
    expect(wrong(draft(), null).faces).toMatch(/not flat/);
    expect(wrong(draft({ words: '  ' }), flat).subject).toBe('Type the words.');
    expect(wrong(draft({ height: '0 mm' }), flat).size).toMatch(/more than 0/);
    expect(wrong(draft({ depth: 'x+' }), flat).depth).toBeTruthy();
    expect(flatOfPick(pick, ctxOf(faceRef([0, 0, 0], [0, 0, 1], 'cylinder')), meshOf([[0, 0, 5], [60, 0, 5], [60, 20, 5], [0, 20, 5]]))).toBeNull();
  });
});
