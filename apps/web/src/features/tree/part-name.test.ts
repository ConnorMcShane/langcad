import { describe, expect, it } from 'vitest';
import type { ModelDocument } from '@cad/document';
import { partNameFor } from './part-name';

function docWith(features: { id: string; name: string }[]): ModelDocument {
  return { features } as unknown as ModelDocument;
}

describe('partNameFor', () => {
  it('names a committed part by its feature name', () => {
    const committed = docWith([{ id: 'extrude_1', name: 'Extrude 1' }]);
    expect(partNameFor(committed, null)('extrude_1')).toBe('Extrude 1');
  });

  it('names a part that is only in the preview by the name typed in the dialog, not its internal id', () => {
    const committed = docWith([]);
    const preview = docWith([{ id: 'extrude_axzojg', name: 'Extrude 1' }]);
    expect(partNameFor(committed, preview)('extrude_axzojg')).toBe('Extrude 1');
  });

  it('prefers the preview name when the preview renames a committed part', () => {
    const committed = docWith([{ id: 'extrude_1', name: 'Extrude 1' }]);
    const preview = docWith([{ id: 'extrude_1', name: 'Boss' }]);
    expect(partNameFor(committed, preview)('extrude_1')).toBe('Boss');
  });

  it('falls back to the committed name, then to the id, when neither document has the feature', () => {
    const committed = docWith([{ id: 'a', name: 'Block' }]);
    const preview = docWith([]);
    const name = partNameFor(committed, preview);
    expect(name('a')).toBe('Block');
    expect(name('zz_unknown')).toBe('zz_unknown');
  });
});
