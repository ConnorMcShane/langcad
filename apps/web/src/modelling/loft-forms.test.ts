// P7-02: the loft form's draft, its order of sections, its optional end point and its build.
import { describe, expect, it } from 'vitest';
import { emptyDocument, type ModelDocument } from '@cad/document';
import type { BuildContext } from './feature-forms';
import { buildLoft, defaultLoftDraft, moveSection, type LoftDraft } from './loft-forms';

const ctx = (doc: ModelDocument = emptyDocument()): BuildContext => ({ doc, featureId: 'lo1', env: new Map(), refOf: () => undefined });
const sec = (id: string) => ({ sketchId: id, outer: [`${id}-c`], holes: [] });

function ready(patch: Partial<LoftDraft> = {}): LoftDraft {
  return { ...defaultLoftDraft('Taper', 'body1'), profiles: [sec('a'), sec('b')], ...patch };
}

describe('moveSection', () => {
  it('moves a section one place in the order, and leaves the list as it is when it cannot move', () => {
    const list = [sec('a'), sec('b'), sec('c')];
    expect(moveSection(list, 0, 1).map((p) => p.sketchId)).toEqual(['b', 'a', 'c']);
    expect(moveSection(list, 2, -1).map((p) => p.sketchId)).toEqual(['a', 'c', 'b']);
    expect(moveSection(list, 0, -1)).toBe(list);
    expect(moveSection(list, 5, 1)).toBe(list);
  });
});

describe('buildLoft', () => {
  it('builds a smooth loft through two sections, as a new body', () => {
    const r = buildLoft(ready(), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature).toMatchObject({ kind: 'loft', ruled: false, operation: 'newBody', profiles: [sec('a'), sec('b')] });
    expect(r.feature.endPoint).toBeUndefined();
  });

  it('refuses a loft with one section, in words', () => {
    const r = buildLoft(ready({ profiles: [sec('a')] }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.profiles).toMatch(/two or more profiles, in order/);
  });

  it('takes a ruled shape, and an end point only when both its sketch and point are chosen', () => {
    const ruled = buildLoft(ready({ ruled: true, endSketch: 'e', endPoint: 'p9' }), ctx());
    expect(ruled.ok && ruled.feature).toMatchObject({ ruled: true, endPoint: { kind: 'sketchPoint', sketchId: 'e', point: 'p9' } });
    const half = buildLoft(ready({ endSketch: 'e', endPoint: '' }), ctx());
    expect(half.ok).toBe(false);
    if (!half.ok) expect(half.errors.endPoint).toMatch(/Choose a point/);
  });
});
