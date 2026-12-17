// P7-00: what each new kind uses in the dependency graph, which body it writes or creates, and what it consumes.
import { describe, expect, it } from 'vitest';
import { buildGraph, consumesBodies, createsBody, featureReferences, writesBody } from '../src/graph/graph';
import type { Feature } from '../src/schema/types';
import { allKindsDocument } from './p7-00-fixture';

const doc = allKindsDocument();
const g = buildGraph(doc);
const feature = (id: string): Feature => doc.features.find((f) => f.id === id)!;

describe('P7-00 graph: what each kind reads', () => {
  it('a split reads its target body: the last writer before it is the dependency', () => {
    expect(g.bodyInputs.get('f7')).toEqual(new Map([['f2', 'f3']]));
    expect(g.deps.get('f:f7')).toContain('f:f3');
  });

  it('a sweep reads its profile sketch and its helix path', () => {
    expect(g.deps.get('f:f9')).toEqual(new Set(['f:s1', 'f:f8']));
  });

  it('a helix reads the parameters of its sizes and nothing else', () => {
    expect(g.deps.get('f:f8')).toEqual(new Set(['p:pW']));
  });

  it('a loft reads its sections and its end point sketch, and the body it joins', () => {
    expect(g.deps.get('f:f10')).toContain('f:s1');
    expect(g.deps.get('f:f10')).toContain('f:s4');
    // The split (f7) wrote the body before the loft, so the loft reads the split's body.
    expect(g.bodyInputs.get('f10')).toEqual(new Map([['f2', 'f7']]));
  });

  it('a thread reads the face it comes from, and the body it cuts (the loft joined it last)', () => {
    expect(g.deps.get('f:f11')).toContain('f:f2');
    expect(g.bodyInputs.get('f11')).toEqual(new Map([['f2', 'f10']]));
    expect(g.deps.get('f:f11')).toContain('f:f10');
  });

  it('a delete body reads each body it removes', () => {
    expect(g.bodyInputs.get('f12')).toEqual(new Map([['f9', 'f9']]));
    expect(g.deps.get('f:f12')).toContain('f:f9');
  });

  it('a thread on a hole reads the hole feature by its id', () => {
    const hole = { ...(feature('f11') as Extract<Feature, { kind: 'thread' }>), subject: { kind: 'hole' as const, featureId: 'h1', point: 'p1' }, threadType: 'internal' as const };
    const d = { ...doc, features: [...doc.features, hole] };
    expect(featureReferences(hole).features).toContain('h1');
    expect(buildGraph(d).issues.some((i) => i.code === 'MISSING_FEATURE' && i.node === 'f:f11')).toBe(true);
  });

  it('a helix or an import reads no body; an import reads its file only through the blob reference', () => {
    expect(g.bodyInputs.get('f8')).toEqual(new Map());
    expect(g.bodyInputs.get('f13')).toEqual(new Map());
    expect(g.deps.get('f:f13')).toEqual(new Set());
  });

  it('an extrude to a plane reads the plane feature it names, and the body it joins', () => {
    const withRef = { ...doc, features: [...doc.features, { id: 'r1', name: 'Plane 1', kind: 'referencePlane' as const, suppressed: false, spec: { method: 'offset' as const, base: { kind: 'origin' as const, plane: 'XY' as const }, distance: { expr: '5 mm' } } }] } as typeof doc;
    const ext = { id: 'g9', name: 'Extrude 9', kind: 'extrude' as const, suppressed: false, profiles: [], direction: { kind: 'oneSide' as const, flip: false }, extent: { kind: 'toPlane' as const, plane: { kind: 'referencePlane' as const, featureId: 'r1' } }, operation: 'join' as const, target: 'f13' };
    const gd = buildGraph({ ...withRef, features: [...withRef.features, ext] });
    expect(gd.deps.get('f:g9')).toContain('f:r1');
    // The extrude that joins to the same body (f14) comes before it, so g9 reads f14's result.
    expect(gd.bodyInputs.get('g9')).toEqual(new Map([['f13', 'f14']]));
  });
});

describe('P7-00 graph: which body each kind writes, creates or consumes', () => {
  const f = (id: string) => feature(id);

  it('a split writes its target, and creates its own body only when it keeps both sides', () => {
    expect(writesBody(f('f7'))).toBe('f2');
    expect(createsBody(f('f7'))).toBe(true);
    const one = { ...(f('f7') as Extract<Feature, { kind: 'split' }>), keep: 'one' as const };
    expect(createsBody(one)).toBe(false);
    expect(writesBody(one)).toBe('f2');
  });

  it('a sweep or a loft creates a body when new, and writes its target otherwise', () => {
    expect(createsBody(f('f9'))).toBe(true);
    expect(writesBody(f('f9'))).toBeUndefined();
    expect(createsBody(f('f10'))).toBe(false);
    expect(writesBody(f('f10'))).toBe('f2');
  });

  it('a helix writes and creates nothing', () => {
    expect(writesBody(f('f8'))).toBeUndefined();
    expect(createsBody(f('f8'))).toBe(false);
  });

  it('a thread writes its target and creates nothing', () => {
    expect(writesBody(f('f11'))).toBe('f2');
    expect(createsBody(f('f11'))).toBe(false);
  });

  it('a delete body consumes its bodies, and a suppressed one consumes nothing', () => {
    expect(writesBody(f('f12'))).toBeUndefined();
    expect(consumesBodies(f('f12'))).toEqual(['f9']);
    expect(consumesBodies({ ...f('f12'), suppressed: true })).toEqual([]);
  });

  it('an import creates a body with its own id', () => {
    expect(createsBody(f('f13'))).toBe(true);
    expect(writesBody(f('f13'))).toBeUndefined();
  });

  it('after a delete body, a later reader of the removed body has no writer to depend on', () => {
    const later = { id: 'z1', name: 'Extrude 9', kind: 'extrude' as const, suppressed: false, profiles: [], direction: { kind: 'oneSide' as const, flip: false }, extent: { kind: 'blind' as const, distance: { expr: '1 mm' } }, operation: 'join' as const, target: 'f9' };
    const gd = buildGraph({ ...doc, features: [...doc.features, later] });
    expect(gd.bodyInputs.get('z1')).toEqual(new Map());
    expect(gd.deps.get('f:z1')).not.toContain('f:f9');
  });

  it('the sample part with one of each new kind has no graph issue', () => {
    expect(g.issues).toEqual([]);
  });
});
