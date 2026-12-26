import { describe, expect, it } from 'vitest';
import {
  addFeature,
  addParameter,
  deleteFeature,
  editFeature,
  moveFeature,
  renameFeature,
  setParameterExpr,
  setProfiles,
  setRollback,
  setSuppressed,
} from '../src/edit/commands';
import { sampleDocument } from '../src/testing/fixtures';
import { EditError, type Feature } from '@cad/language';

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(EditError);
    return (err as EditError).code;
  }
  throw new Error('expected an EditError');
}

describe('commands: features', () => {
  it('adds a feature at the end or at an index, and refuses a duplicate id', () => {
    const doc = sampleDocument();
    const extra: Feature = { id: 'f9', name: 'Note', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '5 mm' } } };
    const added = addFeature(doc, extra, 0);
    expect(added.features[0]!.id).toBe('f9');
    expect(codeOf(() => addFeature(doc, { ...extra, id: 'f2' }))).toBe('DUPLICATE_ID');
    expect(codeOf(() => addFeature(doc, extra, 99))).toBe('BAD_INDEX');
  });

  it('an edit that makes a dependency cycle is refused', () => {
    const doc = editFeature(sampleDocument(), 'f5', (f) => ({ ...f, profiles: [{ sketchId: 'f2', outer: ['e1'], holes: [] }] }) as Feature);
    expect(codeOf(() => editFeature(doc, 'f2', (f) => ({ ...f, extent: { kind: 'toFace', face: { featureId: 'f5', type: 'face', key: 'k', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 0] }, cardinality: 'one' } } }) as Feature))).toBe('CYCLE');
  });

  it('renames trim the name and refuse an empty one', () => {
    expect(renameFeature(sampleDocument(), 'f2', '  Main  ').features.find((f) => f.id === 'f2')!.name).toBe('Main');
    expect(codeOf(() => renameFeature(sampleDocument(), 'f2', '   '))).toBe('BAD_NAME');
    // Its body goes by the same name, until it gets one of its own.
    const doc = sampleDocument();
    const [id, name] = [doc.bodies[0]!.id, doc.features.find((f) => f.id === doc.bodies[0]!.id)!.name];
    const same = { ...doc, bodies: [{ ...doc.bodies[0]!, name }] };
    expect(renameFeature(same, id, 'Lid').bodies[0]!.name).toBe('Lid');
    expect(renameFeature({ ...same, bodies: [{ ...same.bodies[0]!, name: 'Own' }] }, id, 'Lid').bodies[0]!.name).toBe('Own');
  });

  it('suppress toggles the flag and keeps the id and kind', () => {
    const doc = setSuppressed(sampleDocument(), 'f3', true);
    expect(doc.features.find((f) => f.id === 'f3')).toMatchObject({ suppressed: true, kind: 'fillet' });
    expect(codeOf(() => editFeature(doc, 'f3', (f) => ({ ...f, kind: 'shell' }) as never))).toBe('KIND_CHANGED');
  });

  it('delete reports direct dependents and refuses without cascade', () => {
    const doc = sampleDocument();
    const refused = deleteFeature(doc, 'f2');
    expect(refused.document).toBe(doc);
    expect(refused.removed).toEqual([]);
    expect(refused.dependents).toEqual(['f3']);

    const cascaded = deleteFeature(doc, 'f2', { cascade: true });
    expect(cascaded.removed).toEqual(['f2', 'f3']);
    expect(cascaded.document.features.map((f) => f.id)).toEqual(['s1', 's4', 'f5', 'f6']);
    expect(cascaded.document.bodies.map((b) => b.id)).toEqual(['f5']);
  });

  it('delete clears the rollback point when it was removed', () => {
    const doc = { ...sampleDocument(), rollbackFeatureId: 'f6' };
    const out = deleteFeature(doc, 'f6');
    expect(out.removed).toEqual(['f6']);
    expect(out.document.rollbackFeatureId).toBeNull();
  });

  it('reorder is allowed when no body input or reference changes', () => {
    const moved = moveFeature(sampleDocument(), 's4', 0);
    expect(moved.features[0]!.id).toBe('s4');
  });

  it('reorder that changes which feature writes a body is refused', () => {
    // f6 chamfers body f5. Moved to the front, it would read body f5 before f5 writes it.
    expect(codeOf(() => moveFeature(sampleDocument(), 'f6', 0))).toBe('CHANGES_BODY_INPUT');
  });

  it('reorder that puts a feature before one it references is refused', () => {
    expect(codeOf(() => moveFeature(sampleDocument(), 'f2', 0))).toBe('BEFORE_DEPENDENCY');
  });

  it('rollback needs an existing feature or null', () => {
    expect(setRollback(sampleDocument(), 'f3').rollbackFeatureId).toBe('f3');
    expect(setRollback(sampleDocument(), null).rollbackFeatureId).toBeNull();
    expect(codeOf(() => setRollback(sampleDocument(), 'nope'))).toBe('NO_SUCH_FEATURE');
  });

  it('a profile selection must name a sketch of the document', () => {
    const doc = setProfiles(sampleDocument(), 'f2', [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }]);
    expect((doc.features.find((f) => f.id === "f2") as unknown as { profiles: unknown[] }).profiles).toEqual([{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }]);
    expect(codeOf(() => setProfiles(sampleDocument(), 'f2', [{ sketchId: 'f3', outer: ['e1'], holes: [] }]))).toBe('NOT_A_SKETCH');
    expect(codeOf(() => setProfiles(sampleDocument(), 'f3', [{ sketchId: 's1', outer: ['e1'], holes: [] }]))).toBe('NO_PROFILES');
  });
});

describe('commands: parameters', () => {
  it('adds a parameter with a valid name and refuses a duplicate name', () => {
    const doc = sampleDocument();
    const p = { id: 'pN', name: 'spare', kind: 'length' as const, expr: '1 mm', scope: { kind: 'global' as const } };
    expect(addParameter(doc, p).parameters.some((x) => x.id === 'pN')).toBe(true);
    expect(codeOf(() => addParameter(doc, { ...p, id: 'pM', name: 'width' }))).toBe('DUPLICATE_NAME');
  });

  it('sets an expression and refuses an unknown parameter', () => {
    expect(setParameterExpr(sampleDocument(), 'pD', '3 mm').parameters.find((p) => p.id === 'pD')!.expr).toBe('3 mm');
    expect(codeOf(() => setParameterExpr(sampleDocument(), 'nope', '1 mm'))).toBe('NO_SUCH_PARAMETER');
  });
});
