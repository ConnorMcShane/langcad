import { describe, expect, it } from 'vitest';
import { addConfiguration, setActiveConfiguration, setConfigurationOverride } from '../src/edit/commands';
import { applyConfiguration } from '../src/regen/configuration';
import { sampleDocument } from '../src/testing/fixtures';
import { EditError } from '../src/core/diagnostics';

describe('design variants', () => {
  it('adds a named variant with no overrides, and refuses a blank or duplicate name', () => {
    const doc = addConfiguration(sampleDocument(), '  Tall  ');
    const added = doc.configurations.find((c) => c.name === 'Tall')!;
    expect(added.parameterOverrides).toEqual({});
    expect(() => addConfiguration(doc, '')).toThrow(EditError);
    expect(() => addConfiguration(doc, 'tall')).toThrow(EditError);
  });

  it('an override changes the applied model and leaves the base document alone', () => {
    let doc = addConfiguration(sampleDocument(), 'Tall');
    const id = doc.configurations.find((c) => c.name === 'Tall')!.id;
    doc = setConfigurationOverride(doc, id, 'pD', '25 mm');
    doc = setActiveConfiguration(doc, id);
    expect(applyConfiguration(doc).parameters.find((p) => p.id === 'pD')!.expr).toBe('25 mm');
    expect(doc.parameters.find((p) => p.id === 'pD')!.expr).not.toBe('25 mm');
  });

  it('clearing an override removes it; the base shows again', () => {
    let doc = addConfiguration(sampleDocument(), 'Tall');
    const id = doc.configurations.find((c) => c.name === 'Tall')!.id;
    doc = setConfigurationOverride(doc, id, 'pD', '25 mm');
    doc = setConfigurationOverride(doc, id, 'pD', null);
    expect(doc.configurations.find((c) => c.id === id)!.parameterOverrides).toEqual({});
  });

  it('the base variant exists once it is made active, even in a document without one', () => {
    const doc = { ...sampleDocument(), configurations: [] };
    const next = setActiveConfiguration(doc, 'default');
    expect(next.configurations.map((c) => c.id)).toEqual(['default']);
    expect(next.activeConfigurationId).toBe('default');
  });

  it('refuses an unknown variant or parameter', () => {
    const doc = sampleDocument();
    expect(() => setActiveConfiguration(doc, 'nope')).toThrow(EditError);
    expect(() => setConfigurationOverride(doc, 'default', 'nope', '1 mm')).toThrow(EditError);
  });
});
