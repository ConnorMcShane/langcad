import { describe, expect, it } from 'vitest';
import { blockWithHolePart, emptyDocument, type ModelDocument } from '@cad/document';
import { defaultFeatureName, deleteWarning, dependencyNames, faceSelectionsOf, featureRows, featureStatus, owningFeature, plainFailure } from './feature-model';

const sample: ModelDocument = blockWithHolePart(emptyDocument());

describe('plainFailure', () => {
  it('removes the repeated feature label, so "Fillet: fillet: operation failed" reads once', () => {
    expect(plainFailure('fillet: operation failed', 'Fillet')).toBe('The kernel could not complete this step.');
    expect(plainFailure('Fillet: fillet: operation failed', 'Fillet')).toBe('The kernel could not complete this step.');
  });

  it('keeps the rest of a real message, starting with a capital', () => {
    expect(plainFailure('the radius is larger than the faces allow', 'Fillet 1')).toBe('The radius is larger than the faces allow');
  });

  it('keeps a kernel message that does not begin with a label', () => {
    expect(plainFailure('kernel worker failed: cancelled', 'Block')).toBe('Kernel worker failed: cancelled');
  });
});

describe('featureStatus', () => {
  const f1 = sample.features.find((f) => f.id === 'f1')!;

  it('says built, suppressed, rolled back, pending and failed in plain words', () => {
    expect(featureStatus(sample, f1, { state: 'ok' }).label).toBe('Built');
    expect(featureStatus(sample, f1, { state: 'suppressed' }).label).toBe('Suppressed');
    expect(featureStatus(sample, f1, { state: 'rolledBack' }).label).toBe('Rolled back');
    expect(featureStatus(sample, f1, undefined).label).toBe('Waiting to rebuild');
    const failed = featureStatus(sample, f1, { state: 'error', code: 'KERNEL_FAILED', message: 'fillet: operation failed', likelyCause: 'Too big.' });
    expect(failed.tone).toBe('error');
    expect(failed.detail).toBe('The kernel could not complete this step. Too big.');
  });

  it('names the feature that blocks, not its id', () => {
    const f3 = sample.features.find((f) => f.id === 'f3')!;
    expect(featureStatus(sample, f3, { state: 'blocked', because: ['f:f1'] }).label).toBe('Blocked by Block');
  });
});

describe('dependencies and deletion', () => {
  it('lists what a feature reads and what reads it, by name', () => {
    const deps = dependencyNames(sample, 'f1');
    const name = (id: string) => sample.features.find((f) => f.id === id)!.name;
    expect(deps.dependsOn).toEqual([name('s1')]);
    expect(deps.dependents).toEqual([name('f2'), name('f3')]);
  });

  it('the delete warning lists every direct dependant, or is null when there are none', () => {
    expect(deleteWarning(sample, 'f1')).toContain(sample.features.find((f) => f.id === 'f2')!.name);
    expect(deleteWarning(sample, 'f3')).toBeNull();
  });
});

describe('rows and default names', () => {
  it('rows after the rollback bar are rolled back', () => {
    const doc = { ...sample, rollbackFeatureId: 'f1' };
    const rows = featureRows(doc, {});
    expect(rows.find((r) => r.id === 'f1')?.rolledBack).toBe(false);
    expect(rows.find((r) => r.id === 'r1')?.rolledBack).toBe(true);
  });

  it('a new feature name is the next free number for its kind', () => {
    expect(defaultFeatureName(sample, 'extrude')).toBe('Extrude 1');
    expect(defaultFeatureName({ ...sample, features: [...sample.features, { ...sample.features[0]!, id: 'x', name: 'Extrude 1' }] }, 'extrude')).toBe('Extrude 2');
  });
});

describe('selection of a feature', () => {
  it('a face key names the feature that made it, and a feature selects its own faces', () => {
    expect(owningFeature({ kind: 'face', bodyId: 'f1', index: 0, key: 'f1/cap:top' })).toBe('f1');
    expect(owningFeature({ kind: 'body', bodyId: 'f1' })).toBeNull();
    const faces = faceSelectionsOf('f1', {
      f1: { faces: ['f1/cap:top', 'f1/lat:e1', undefined, 'f2/gen:x'], edges: [], vertices: [] },
    });
    expect(faces.map((f) => (f.kind === 'face' ? f.index : -1))).toEqual([0, 1]);
  });
});
