import { describe, expect, it } from 'vitest';
import { cableRoute, type CableFeature, type ModelDocument, type TopoRef } from '@cad/document';
import { buildCable, defaultCableDraft, draftFromCable, wayBetween } from './cable-forms';
import { envFromValues, type BuildContext, type Pick } from './feature-forms';

type V3 = readonly [number, number, number];
const face = (key: string, geom: string, centroid: V3, axis: V3): TopoRef => ({ featureId: key, type: 'face', key, cardinality: 'one', fingerprint: { type: 'face', geom, centroid, axis } });
const REFS: Record<string, TopoRef> = {
  left: face('left', 'plane', [-35, 0, 10], [1, 0, 0]),
  right: face('right', 'plane', [35, 0, 10], [-1, 0, 0]),
  top: face('top', 'plane', [40, 5, 20], [0, 0, 1]),
  round: face('round', 'cylinder', [0, 0, 0], [0, 0, 1]),
};
const pick = (key: string): Pick => ({ bodyId: key, index: 0, key });
const doc = { features: [], parameters: [] } as unknown as ModelDocument;
const ctx: BuildContext = { doc, featureId: 'c', env: envFromValues(doc, new Map() as never), refOf: (p) => REFS[p.key] as TopoRef };
const draft = defaultCableDraft('Cable 1');

describe('a cable between two faces', () => {
  it('runs straight between faces that look at each other', () => {
    const r = buildCable(draft, [pick('left'), pick('right')], ctx);
    expect(r.ok && r.feature).toEqual({
      id: 'c', name: 'Cable 1', kind: 'cable', suppressed: false, diameter: { expr: '3 mm' },
      route: [[{ expr: '-35 mm' }, { expr: '0 mm' }, { expr: '10 mm' }], [{ expr: '35 mm' }, { expr: '0 mm' }, { expr: '10 mm' }]],
    });
  });
  it('leaves each face straight and has room for its bends, whichever way the faces look', () => {
    const ways: readonly V3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const out of ways) for (const back of ways) {
      const [a, b] = [{ at: [0, 0, 0] as V3, out }, { at: [60, 25, 10] as V3, out: back }];
      const way = wayBetween(a, b, 9);
      expect(way, `${out} ${back}`).not.toBeNull();
      const r = cableRoute(way!, 9);
      if ('kind' in r) throw new Error(r.kind);
      r.dir.forEach((x, k) => expect(x).toBeCloseTo(out[k]!, 6));
    }
  });
  it('says what to click, and refuses a round face', () => {
    expect(buildCable(draft, [], ctx)).toMatchObject({ ok: false, errors: { faces: expect.stringContaining('starts') } });
    expect(buildCable(draft, [pick('left')], ctx)).toMatchObject({ ok: false, errors: { faces: expect.stringContaining('ends') } });
    expect(buildCable(draft, [pick('left'), pick('round')], ctx)).toMatchObject({ ok: false, errors: { faces: expect.stringContaining('not flat') } });
  });
  it('refuses sizes that cannot be', () => {
    const both = [pick('left'), pick('top')];
    expect(buildCable({ ...draft, diameter: '0 mm' }, both, ctx)).toMatchObject({ ok: false, errors: { diameter: expect.any(String) } });
    expect(buildCable({ ...draft, bend: '1 mm' }, both, ctx)).toMatchObject({ ok: false, errors: { radius: expect.any(String) } });
  });
  it('names both ends or neither, and keeps the names', () => {
    const both = [pick('left'), pick('right')];
    expect(buildCable({ ...draft, startPin: 'Pico GP5' }, both, ctx)).toMatchObject({ ok: false, errors: { subject: expect.any(String) } });
    const named = buildCable({ ...draft, startPin: ' Pico GP5', endPin: 'encoder A' }, both, ctx);
    const f = (named.ok && named.feature) as CableFeature;
    expect(f.pins).toEqual(['Pico GP5', 'encoder A']);
    const again = buildCable(draftFromCable(f), [], ctx);
    expect(again.ok && again.feature).toEqual(f);
  });
  it('keeps the way of a stored cable until faces are clicked', () => {
    const built = buildCable({ ...draft, bend: '12 mm' }, [pick('left'), pick('top')], ctx);
    const f = (built.ok && built.feature) as CableFeature;
    const again = buildCable({ ...draftFromCable(f), diameter: '4 mm' }, [], ctx);
    expect(again.ok && again.feature).toEqual({ ...f, diameter: { expr: '4 mm' } });
  });
});
