// P7-00: the reference walk. A name used in a new kind is renamed, a feature a new kind uses is reported as used by it,
// and a delete is refused or cascades, as it does for an older kind.
import { describe, expect, it } from 'vitest';
import { deleteFeature, addFeature } from '../src/edit/commands';
import { directDependents } from '../src/graph/graph';
import { deleteParameter, parameterUsage, renameParameter } from '../src/params/parameters';
import { allKindsDocument } from './p7-00-fixture';

describe('P7-00 references: used by', () => {
  const doc = allKindsDocument();

  it('the helix that a sweep follows is reported as used by the sweep', () => {
    expect(directDependents(doc, 'f8')).toEqual(['f9']);
  });

  it('a sketch used by a sweep and a loft is reported as used by them, and by the sample extrude that made the first body', () => {
    expect(directDependents(doc, 's1')).toEqual(['f2', 'f9', 'f10']);
  });

  it('an imported body is used by the extrude that joins to it', () => {
    expect(directDependents(doc, 'f13')).toEqual(['f14']);
  });
});

describe('P7-00 references: delete', () => {
  const doc = allKindsDocument();

  it('deleting a feature that a new kind uses is refused, and lists the users', () => {
    const r = deleteFeature(doc, 'f13');
    expect(r.removed).toEqual([]);
    expect(r.dependents).toEqual(['f14']);
    expect(r.document).toBe(doc);
  });

  it('deleting the helix with cascade also removes the sweep that follows it, and the delete body that removes that sweep', () => {
    const r = deleteFeature(doc, 'f8', { cascade: true });
    expect(r.removed).toEqual(['f8', 'f9', 'f12']);
    expect(r.document.features.map((f) => f.id)).not.toContain('f9');
  });

  it('deleting a body-creating feature that a delete body removes is reported as used by it', () => {
    expect(deleteFeature(doc, 'f9').dependents).toEqual(['f12']);
  });
});

describe('P7-00 references: parameters', () => {
  const doc = allKindsDocument();

  it('a parameter used by a helix is listed as used by that feature', () => {
    expect(parameterUsage(doc, 'pW').featuresUsing).toContain('f8');
  });

  it('renaming a parameter rewrites every expression in the new kinds that names it', () => {
    const next = renameParameter(doc, 'pW', 'track');
    const helix = next.features.find((f) => f.id === 'f8') as Extract<(typeof next.features)[number], { kind: 'helix' }>;
    expect(helix.start.kind === 'radius' ? helix.start.radius : undefined).toEqual({ expr: 'track / 8' });
  });

  it('a parameter used by a new kind cannot be deleted', () => {
    expect(() => deleteParameter(doc, 'pW')).toThrow(/is used by/);
  });

  it('adding a new kind that uses a feature after it is refused, as for an older kind', () => {
    const late = { id: 'late', name: 'Sweep 9', kind: 'sweep' as const, suppressed: false, profiles: [{ sketchId: 's1', outer: ['e1'], holes: [] }], path: { kind: 'helix' as const, featureId: 'f8' }, corner: 'mitre' as const, orientation: 'follow' as const, operation: 'newBody' as const };
    expect(() => addFeature(doc, late, 0)).toThrow(/would come before/);
  });
});
