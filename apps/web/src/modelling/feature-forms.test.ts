import { describe, expect, it } from 'vitest';
import { ANGLE, LENGTH, blockWithHolePart, emptyDocument, evaluateQuantity, type Env, type Feature, type TopoRef } from '@cad/document';
import { buildEdgeOp, buildExtrude, buildRevolve, buildShell, checkScalar, defaultDraft, draftFromFeature, envFromValues, type BuildContext, type ExtrudeDraft } from './feature-forms';

const doc = blockWithHolePart(emptyDocument());
const env: Env = new Map([
  ['depth', { kind: 'num', value: 20, dim: LENGTH }],
  ['fillet_radius', { kind: 'num', value: 2, dim: LENGTH }],
]);

/** The message a refused build shows for one field, or '' when it was accepted. */
const errOf = (r: { ok: boolean; errors?: Record<string, string | undefined> }, field: string): string => (r.ok ? '' : (r.errors?.[field] ?? ''));

function ctx(refOk = true, id = 'f9'): BuildContext {
  const ref = (pick: { bodyId: string; index: number }, kind: 'face' | 'edge'): TopoRef | undefined =>
    refOk ? { featureId: pick.bodyId, type: kind, key: `${pick.bodyId}/k${pick.index}`, fingerprint: { type: kind, geom: 'plane', centroid: [0, 0, 0] }, cardinality: 'one' } : undefined;
  return { doc, featureId: id, env, refOf: ref };
}

const base: ExtrudeDraft = {
  kind: 'extrude',
  name: 'Extrude 1',
  profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
  direction: 'oneSide',
  flip: false,
  extent: 'blind',
  distance: '10 mm',
  distance2: '0 mm',
  offset: '',
  operation: 'newBody',
  target: '',
};

describe('checkScalar', () => {
  it('a bare number takes the field unit: 25 is 25 mm in a length field, 45 is 45 deg in an angle field', () => {
    expect(checkScalar('25', LENGTH, env)).toMatchObject({ ok: true, expr: '25 mm', value: 25 });
    expect(checkScalar('45', ANGLE, env)).toMatchObject({ ok: true, expr: '45 deg' });
  });

  it('a parameter name is accepted and its value is checked', () => {
    expect(checkScalar('depth * 2', LENGTH, env)).toMatchObject({ ok: true, expr: 'depth * 2', value: 40 });
  });

  it('a dimensionless expression takes the unit of the field', () => {
    const r = checkScalar('2 + 3', LENGTH, env);
    expect(r).toMatchObject({ ok: true, expr: '(2 + 3) * 1 mm' });
  });

  it('an unknown name is refused in words', () => {
    const r = checkScalar('wall * 2', LENGTH, env);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/Unknown name/);
  });

  it('a length where an angle is wanted is refused, and the message says what to type', () => {
    const r = checkScalar('5 mm', ANGLE, env);
    expect(r).toMatchObject({ ok: false, message: 'Use an angle, such as 45 deg.' });
  });

  it('the stored expression evaluates to the same length the field shows', () => {
    const r = checkScalar('1 in', LENGTH, env);
    expect(r.ok).toBe(true);
    if (r.ok) expect(evaluateQuantity(r.expr, env, LENGTH).value).toBeCloseTo(25.4, 9);
  });
});

describe('extrude', () => {
  it('builds a new-body extrude from a profile, with its distance as an expression', () => {
    const r = buildExtrude({ ...base, distance: 'depth' }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feature).toMatchObject({ kind: 'extrude', id: 'f9', operation: 'newBody', extent: { kind: 'blind', distance: { expr: 'depth' } } });
      expect(r.feature).not.toHaveProperty('target');
    }
  });

  it('refuses with no profile, with a message beside the field', () => {
    const r = buildExtrude({ ...base, profiles: [] }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.profiles).toMatch(/Select a profile/);
  });

  it('join, cut and intersect need a target body', () => {
    const r = buildExtrude({ ...base, operation: 'cut', target: '' }, ctx());
    expect(errOf(r, 'target')).toMatch(/Choose the body/);
    const ok = buildExtrude({ ...base, operation: 'cut', target: 'f1' }, ctx());
    expect(ok.ok && ok.feature).toMatchObject({ operation: 'cut', target: 'f1' });
  });

  it('through all takes one side or both, and needs no distance', () => {
    expect(buildExtrude({ ...base, extent: 'throughAll', direction: 'twoSided' }, ctx()).ok).toBe(false);
    expect(buildExtrude({ ...base, extent: 'throughAll', direction: 'symmetric' }, ctx()).ok).toBe(true);
    const r = buildExtrude({ ...base, extent: 'throughAll', distance: 'not a number' }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.feature.extent).toEqual({ kind: 'throughAll' });
  });

  it('a zero distance is refused', () => {
    const r = buildExtrude({ ...base, distance: '0 mm' }, ctx());
    expect(errOf(r, 'distance')).toBe('Enter a length greater than 0.');
  });
});

describe('revolve', () => {
  it('needs an axis line of the profile sketch and an angle up to a full turn', () => {
    const none = buildRevolve({ kind: 'revolve', name: 'Revolve 1', profiles: base.profiles, axisSketch: '', axisLine: '', angle: '360 deg', operation: 'newBody', target: '' }, ctx());
    expect(errOf(none, 'axis')).toMatch(/Choose a line/);
    const big = buildRevolve({ kind: 'revolve', name: 'R', profiles: base.profiles, axisSketch: 's1', axisLine: 'e1', angle: '400 deg', operation: 'newBody', target: '' }, ctx());
    expect(errOf(big, 'angle')).toMatch(/full turn/);
    const ok = buildRevolve({ kind: 'revolve', name: 'R', profiles: base.profiles, axisSketch: 's1', axisLine: 'e1', angle: '90', operation: 'newBody', target: '' }, ctx());
    expect(ok.ok && ok.feature).toMatchObject({ kind: 'revolve', angle: { expr: '90 deg' }, axis: { sketchId: 's1', lineId: 'e1' } });
  });
});

describe('fillet, chamfer and shell', () => {
  const picks = [{ bodyId: 'f1', index: 3, key: 'f1/edge:3' }];

  it('a fillet takes its edges as references and its radius as an expression', () => {
    const r = buildEdgeOp({ kind: 'fillet', name: 'Fillet 1', size: 'fillet_radius' }, picks, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.feature).toMatchObject({ kind: 'fillet', target: 'f1', radius: { expr: 'fillet_radius' } });
  });

  it('edges from two bodies are refused, and no edge picked is refused with a reason', () => {
    const two = buildEdgeOp({ kind: 'chamfer', name: 'C', size: '1 mm' }, [picks[0]!, { bodyId: 'f2', index: 1, key: 'f2/edge:1' }], ctx());
    expect(errOf(two, 'edges')).toMatch(/one body/);
    const none = buildEdgeOp({ kind: 'chamfer', name: 'C', size: '1 mm' }, [], ctx());
    expect(errOf(none, 'edges')).toMatch(/Pick at least one edge/);
  });

  it('an edge that is no longer on the model is asked to be picked again', () => {
    const r = buildEdgeOp({ kind: 'fillet', name: 'F', size: '1 mm' }, picks, ctx(false));
    expect(errOf(r, 'edges')).toMatch(/Pick it again/);
  });

  it('a shell needs an open face and a positive thickness, and is inward', () => {
    const r = buildShell({ kind: 'shell', name: 'Shell 1', thickness: '2 mm' }, [{ bodyId: 'f1', index: 0, key: 'f1/face:0' }], ctx());
    expect(r.ok && r.feature).toMatchObject({ kind: 'shell', direction: 'inward', thickness: { expr: '2 mm' } });
    const none = buildShell({ kind: 'shell', name: 'S', thickness: '2 mm' }, [], ctx());
    expect(errOf(none, 'faces')).toMatch(/Pick at least one face/);
  });
});

describe('editing a feature', () => {
  it('a draft read from a feature builds the same feature again', () => {
    const features = doc.features;
    const f3 = features.find((f) => f.id === 'f3') as Feature;
    const draft = draftFromFeature(f3);
    expect(draft).toMatchObject({ kind: 'fillet', size: 'fillet_radius' });
    const again = buildEdgeOp(draft as never, [{ bodyId: 'f1', index: 1, key: 'f1/edge:1' }], ctx(true, 'f3'));
    expect(again.ok).toBe(true);
  });

  it('a default draft for a kind has the expected starting values', () => {
    expect(defaultDraft('extrude', 'Extrude 1', '')).toMatchObject({ distance: '10 mm', operation: 'newBody' });
    expect(defaultDraft('revolve', 'Revolve 1', '')).toMatchObject({ angle: '360 deg' });
  });

  it('parameter values reach the checks by name, and a broken parameter is left out', () => {
    const values = new Map([[doc.parameters[0]!.id, { kind: 'num' as const, value: 20, dim: LENGTH }]]);
    const e = envFromValues(doc, values);
    expect(e.has('depth')).toBe(true);
    expect(e.size).toBe(1);
  });
});
