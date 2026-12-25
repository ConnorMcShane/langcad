import { describe, expect, it } from 'vitest';
import { emptyDocument, type TopoRef } from '@cad/document';
import type { BuildContext } from './feature-forms';
import { buildStandardPart, defaultStandardPartDraft, draftFromStandardPart, fitNote, insertUnder, oneEach, proposed, seatOf, sizeFor, type Seat, type StandardPartDraft } from './standard-part-forms';

const ctx: BuildContext = { doc: emptyDocument(), featureId: 'x', env: new Map(), refOf: () => undefined };
const hole = (diameter: number, low = 0, high = 8, x = 0): Seat => ({ diameter, axis: 2, low: [x, 5, low], high: [x, 5, high] });
const draft = (p: Partial<StandardPartDraft> = {}): StandardPartDraft => ({ ...defaultStandardPartDraft('Screw 1'), ...p });
const build = (d: StandardPartDraft, seats: (Seat | null)[]) => {
  const r = buildStandardPart(d, seats, ctx);
  if (!r.ok) throw new Error(r.message);
  return r.feature;
};
const at = (d: StandardPartDraft, ...seats: Seat[]) => { const f = build(d, seats); return [f.facing, ...f.places.map((p) => p.map((x) => x.expr).join(' '))]; };

describe('a bought part in a hole', () => {
  it('reads the hole from its wall, and refuses a flat face and a slanted hole', () => {
    const ref = (over: object): TopoRef => ({ featureId: 'p', type: 'face', key: 'k', cardinality: 'one', fingerprint: { type: 'face', geom: 'cylinder', centroid: [0, 0, 0], axis: [0, 0, -1], location: [3, 4, 99], radius: 1.7, ...over } });
    const points = [[3, 5.7, 2], [3, 5.7, 10]] as const;
    expect(seatOf(ref({}), points)).toEqual({ diameter: 3.4, axis: 2, low: [3, 4, 2], high: [3, 4, 10] });
    expect(seatOf(ref({ geom: 'plane' }), points)).toBeNull();
    expect(seatOf(ref({ axis: [0, 0.6, 0.8] }), points)).toBeNull();
    expect(seatOf(undefined, points)).toBeNull();
  });
  it('proposes the size and a length from the shop, and leaves what the user chose', () => {
    expect(['2.2', '3.4', '4.5', '5.5', '6.6', '9'].map((d) => sizeFor('screw', Number(d)))).toEqual(['M2', 'M3', 'M4', 'M5', 'M6', 'M8']);
    expect(sizeFor('bearing', 22.1)).toBe('608');
    expect(sizeFor('bearing', 60)).toBeUndefined();
    // 8 mm of plate and a nut of 3.2 mm.
    expect(proposed(draft(), [hole(4.5)])).toMatchObject({ size: 'M4', length: '12 mm' });
    expect(proposed(draft({ autoSize: false, autoLength: false }), [hole(4.5)])).toMatchObject({ size: 'M3', length: '10 mm' });
  });
  it('puts a screw on top, a nut below and a bearing inside, and each on the other end when asked', () => {
    expect(at(draft(), hole(3.4))).toEqual(['Z', '0 mm 5 mm 8 mm']);
    expect(at(draft({ otherEnd: true }), hole(3.4))).toEqual(['-Z', '0 mm 5 mm 0 mm']);
    expect(at(draft({ part: 'nut' }), hole(3.4))).toEqual(['-Z', '0 mm 5 mm 0 mm']);
    expect(at(draft({ part: 'bearing', size: '608' }), hole(22, 1))).toEqual(['Z', '0 mm 5 mm 1 mm']);
    expect(at(draft({ part: 'bearing', size: '608', otherEnd: true }), hole(22, 1))).toEqual(['-Z', '0 mm 5 mm 8 mm']);
    // One with a flange rests on the face beside its hole.
    expect(at(draft({ part: 'bearing', size: 'F608' }), hole(22, 1))).toEqual(['Z', '0 mm 5 mm 8 mm']);
    expect(at(draft({ part: 'bearing', size: 'F608', otherEnd: true }), hole(22, 1))).toEqual(['-Z', '0 mm 5 mm 1 mm']);
  });
  it('lets a countersunk head stand as high as its slope makes it', () => {
    // M3: 6.72 across, on a hole of 3.4: (6.72 - 3.4) / 2 above the end of the hole.
    expect(at(draft({ head: 'countersunk' }), hole(3.4, 0, 6))).toEqual(['Z', '0 mm 5 mm 7.66 mm']);
  });
  it('proposes a brass insert for its hole, flush with the open end, and says when the hole does not suit it', () => {
    expect(['3.2', '4', '5.6', '6.5', '9'].map((d) => sizeFor('insert', Number(d)))).toEqual(['M2', 'M3', 'M4', 'M5', undefined]);
    expect(at(draft({ part: 'insert' }), hole(4))).toEqual(['Z', '0 mm 5 mm 8 mm']);
    expect(fitNote(draft({ part: 'insert' }), hole(4))).toBeNull();
    expect(fitNote(draft({ part: 'insert' }), hole(3.4))).toContain('push the plastic out');
    expect(fitNote(draft({ part: 'insert' }), hole(4.6))).toContain('loose');
    expect(fitNote(draft({ part: 'insert' }), hole(4, 0, 6))).toContain('Make it 6.7 mm');
  });
  it('gives a screw the size of the insert behind its hole, and a length that ends in it', () => {
    const doc = { ...emptyDocument(), features: [build(draft({ part: 'insert' }), [hole(4)])] };
    const lid = hole(3.4, 8, 11);
    expect(insertUnder(doc, new Map(), lid)).toBe('M3');
    expect(insertUnder(doc, new Map(), hole(3.4, 8, 11, 20))).toBeUndefined();
    // 3 mm of lid and 5.7 mm of insert: 8 mm goes in, 10 mm would stand on the bottom of the hole.
    expect(proposed(draft(), [lid], 'M3')).toMatchObject({ size: 'M3', length: '8 mm' });
  });
  it('puts one part in each hole, also when a hole has two walls', () => {
    expect(oneEach([hole(3.4), hole(3.4), hole(3.4, 0, 8, 20)])).toHaveLength(2);
    expect(build(draft(), [hole(3.4), hole(3.4), hole(3.4, 0, 8, 20)]).places).toHaveLength(2);
  });
  it('says what is missing or does not fit', () => {
    expect(buildStandardPart(draft(), [], ctx)).toMatchObject({ ok: false, errors: { faces: expect.stringContaining('Click') } });
    expect(buildStandardPart(draft(), [null], ctx)).toMatchObject({ ok: false, errors: { faces: expect.stringContaining('not the wall') } });
    expect(buildStandardPart(draft(), [hole(3.4), { ...hole(3.4), axis: 0 }], ctx)).toMatchObject({ ok: false, errors: { faces: expect.stringContaining('different ways') } });
    expect(buildStandardPart(draft({ length: '0 mm' }), [hole(3.4)], ctx)).toMatchObject({ ok: false, errors: { length: expect.any(String) } });
    expect(fitNote(draft({ size: 'M5' }), hole(3.4))).toContain('cuts into the wall');
    expect(fitNote(draft({ part: 'bearing', size: '608' }), hole(20))).toContain('does not go in');
    expect(fitNote(draft(), hole(3.4))).toBeNull();
  });
  it('keeps its place when only the size is edited', () => {
    const f = build(draft(), [hole(3.4)]);
    const again = build({ ...draftFromStandardPart(f), size: 'M4' }, []);
    expect(again).toEqual({ ...f, size: 'M4' });
  });
});
