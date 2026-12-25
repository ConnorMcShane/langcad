import { describe, expect, it } from 'vitest';
import type { ModelDocument, PlaceFeature, TopoRef } from '@cad/document';
import { envFromValues, type BuildContext, type Pick } from './feature-forms';
import { buildPlace, defaultPlaceDraft, draftFromPlace, facesOfPlace, fitOf, nextClick, pairsOf, picksInUse } from './place-forms';

const ref = (key: string, geom: string): TopoRef => ({ featureId: key.split('.')[0]!, type: 'face', key, cardinality: 'one', fingerprint: { type: 'face', geom, centroid: [0, 0, 0] } });
const REFS: Record<string, TopoRef> = Object.fromEntries((['wheel.side:plane', 'wheel.back:plane', 'wheel.bore:cylinder', 'frame.wall:plane', 'frame.rod:cylinder', 'frame.ball:sphere'] as const).map((x) => { const [k, g] = x.split(':'); return [k!, ref(k!, g!)]; }));
const pick = (key: string): Pick => ({ bodyId: key.split('.')[0]!, index: 0, key });
const doc = { features: [], parameters: [] } as unknown as ModelDocument;
const ctx: BuildContext = { doc, featureId: 'p', env: envFromValues(doc, new Map() as never), refOf: (p) => REFS[p.key] as TopoRef };
const draft = defaultPlaceDraft('Place 1');
const all = ['wheel.bore', 'frame.rod', 'frame.wall', 'wheel.side'].map(pick);

describe('fitting two parts together', () => {
  it('pairs flat faces and round ones, whatever the order of the clicks', () => {
    const r = buildPlace(draft, all, ctx);
    expect(r.ok && r.feature).toEqual({
      id: 'p', name: 'Place 1', kind: 'place', suppressed: false, target: 'wheel', copy: false,
      touch: { face: REFS['wheel.side'], on: { kind: 'face', target: 'frame', face: REFS['frame.wall'] } },
      line: { axis: { kind: 'cylinder', face: REFS['wheel.bore'] }, to: { kind: 'cylinder', face: REFS['frame.rod'] }, target: 'frame' },
    });
  });
  it('moves the other part when that is chosen, and keeps a space, a turn and a copy', () => {
    const r = buildPlace({ ...draft, moves: 'frame', gap: '0.5', turn: '90 deg', copy: true }, all, ctx);
    expect(r.ok && r.feature).toMatchObject({ target: 'frame', copy: true, gap: { expr: '0.5 mm' }, turn: { expr: '90 deg' }, line: { target: 'wheel' } });
  });
  it('says what to click next, and refuses half a pair', () => {
    expect(nextClick(fitOf(draft, [], ctx.refOf))).toContain('part that moves');
    expect(nextClick(fitOf(draft, all.slice(0, 1), ctx.refOf))).toBe('Now click a round face on the other part.');
    expect(buildPlace(draft, all.slice(0, 3), ctx).ok).toBe(false);
    expect(buildPlace(draft, [pick('wheel.bore'), pick('frame.ball')], ctx)).toMatchObject({ ok: false, errors: { faces: expect.stringContaining('neither flat nor round') } });
  });
  it('lets a later click take the place of an earlier one', () => {
    const picks = [pick('wheel.side'), pick('frame.wall'), pick('wheel.back')];
    const fit = fitOf({ ...draft, moves: 'wheel' }, picks, ctx.refOf);
    expect(picksInUse(fit, picks).map((p) => p.key)).toEqual(['frame.wall', 'wheel.back']);
    expect(pairsOf(fit)).toBe(1);
  });
  it('picks a stored step again, and keeps what was written with a plane', () => {
    const built = buildPlace(draft, all, ctx);
    const f = (built.ok && built.feature) as PlaceFeature;
    expect(facesOfPlace(f).map((x) => x.ref.key)).toEqual(['wheel.side', 'frame.wall', 'wheel.bore', 'frame.rod']);
    expect(draftFromPlace(f)).toEqual({ ...draft, moves: 'wheel' });
    const onGround: PlaceFeature = { ...f, touch: { face: f.touch!.face, on: { kind: 'origin', plane: 'XY' } } };
    const again = buildPlace(draftFromPlace(onGround), [pick('wheel.bore'), pick('frame.rod')], ctx);
    expect(again.ok && again.feature).toEqual(onGround);
  });
});
