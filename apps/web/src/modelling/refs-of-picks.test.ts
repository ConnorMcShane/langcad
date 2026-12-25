import type { TopoRef } from '@cad/document';
import { describe, expect, it } from 'vitest';
import { refsOfPicks, type BuildContext, type Pick } from './feature-forms';

const pick = (key: string): Pick => ({ bodyId: 'bar', index: 0, key });
const ref = (key: string): TopoRef => ({ featureId: 'bar', type: 'edge', key, fingerprint: { type: 'edge', geom: 'line', centroid: [0, 0, 0] }, cardinality: 'one' });
const rule: TopoRef = { ...ref('edges(bar.top)'), cardinality: 'many', query: { kind: 'select', on: ['bar/cap:top'] } };
const ctx = { refOf: (p: Pick) => (p.key === 'gone' ? undefined : ref(p.key)), stored: [{ ref: rule, picks: [pick('a'), pick('b')] }, { ref: ref('broken'), picks: [] }] } as unknown as BuildContext;

describe('the references of what is picked', () => {
  it('keep a rule while all of its edges are picked, also when others are added', () => {
    expect(refsOfPicks([pick('b'), pick('a')], 'edge', ctx)).toEqual([rule]);
    expect(refsOfPicks([pick('a'), pick('b'), pick('c')], 'edge', ctx)).toEqual([rule, ref('c')]);
  });
  it('are the edges themselves once one of the rule is taken out', () => {
    expect(refsOfPicks([pick('a')], 'edge', ctx)).toEqual([ref('a')]);
  });
  it('are none when a pick is no longer there', () => {
    expect(refsOfPicks([pick('a'), pick('b'), pick('gone')], 'edge', ctx)).toBeUndefined();
  });
});
