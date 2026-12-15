import { describe, expect, it } from 'vitest';
import { deleteParameter, dependencyListing, parameterUsage, renameParameter, unusedParameters } from '../src/params/parameters';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import { EditError } from '../src/core/diagnostics';

describe('parameters', () => {
  it('renaming a parameter rewrites every expression that reads it, in parameters, features and configurations', () => {
    const doc = { ...sampleDocument(), configurations: [{ id: 'c', name: 'C', parameterOverrides: { pFR: 'depth * 2' }, suppressionOverrides: {} }] };
    const next = renameParameter(doc, 'pD', 'thickness');
    expect(next.parameters.find((p) => p.id === 'pD')!.name).toBe('thickness');
    expect(next.parameters.find((p) => p.id === 'pFR')!.expr).toBe('min(height, thickness) / 5');
    const f2 = next.features.find((f) => f.id === 'f2') as { extent: { distance: { expr: string } } };
    expect(f2.extent.distance.expr).toBe('thickness');
    expect(next.configurations[0]!.parameterOverrides.pFR).toBe('thickness * 2');
  });

  it('a rename to an existing or invalid name is refused with a code', () => {
    const doc = sampleDocument();
    expect(() => renameParameter(doc, 'pD', 'width')).toThrow(EditError);
    expect(() => renameParameter(doc, 'pD', 'sin')).toThrow(EditError);
    expect(() => renameParameter(doc, 'pD', '2fast')).toThrow(EditError);
    try {
      renameParameter(doc, 'pD', 'width');
    } catch (err) {
      expect((err as EditError).code).toBe('DUPLICATE_NAME');
    }
  });

  it('usage names the readers, the features and the configurations', () => {
    const u = parameterUsage(sampleDocument(), 'pD');
    expect(u.readBy).toEqual(['pFR']);
    expect(u.featuresUsing).toEqual(['f2']);
    expect(u.configurationsOverriding).toEqual(['thin']);
  });

  it('deleting a parameter in use is refused and names its users', () => {
    expect(() => deleteParameter(sampleDocument(), 'pD')).toThrow(/PARAMETER_IN_USE|used by/);
  });

  it('an unused parameter can be listed and deleted', () => {
    const doc = { ...sampleDocument(), parameters: [...sampleDocument().parameters, { id: 'pX', name: 'spare', kind: 'length' as const, expr: '1 mm', scope: { kind: 'global' as const } }] };
    expect(unusedParameters(doc)).toEqual(['pX']);
    const after = deleteParameter(doc, 'pX');
    expect(after.parameters.some((p) => p.id === 'pX')).toBe(false);
  });

  it('the dependency listing contains every edge of the graph, sorted', () => {
    const edges = dependencyListing(setParamExpr(sampleDocument(), 'chamfer', '1 mm'));
    expect(edges).toContainEqual({ from: 'p:pFR', to: 'p:pH' });
    const sorted = [...edges].sort((a, b) => (a.from === b.from ? (a.to < b.to ? -1 : 1) : a.from < b.from ? -1 : 1));
    expect(edges).toEqual(sorted);
  });
});
