import { describe, expect, it } from 'vitest';
import {
  describeSelection,
  isSameSelection,
  remapItem,
  remapSelection,
  selectionKey,
  toggleSelection,
  type SelectionItem,
} from './selection';

const face = (bodyId: string, index: number): SelectionItem => ({ kind: 'face', bodyId, index });
const edge = (bodyId: string, index: number): SelectionItem => ({ kind: 'edge', bodyId, index });

describe('selection keys', () => {
  it('gives each kind and index a distinct key, with reference ids unprefixed', () => {
    const keys = [
      selectionKey({ kind: 'reference', id: 'plane-xy' }),
      selectionKey({ kind: 'body', bodyId: 'a' }),
      selectionKey(face('a', 0)),
      selectionKey(edge('a', 0)),
      selectionKey({ kind: 'vertex', bodyId: 'a', index: 0 }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[0]).toBe('plane-xy');
  });

  it('compares items by key', () => {
    expect(isSameSelection(face('a', 2), face('a', 2))).toBe(true);
    expect(isSameSelection(face('a', 2), edge('a', 2))).toBe(false);
  });
});

describe('toggleSelection', () => {
  it('adds an absent item and removes a present one, without mutating the input', () => {
    const start = [face('a', 1)];
    const added = toggleSelection(start, edge('a', 1));
    expect(added).toEqual([face('a', 1), edge('a', 1)]);
    expect(toggleSelection(added, face('a', 1))).toEqual([edge('a', 1)]);
    expect(start).toEqual([face('a', 1)]);
  });
});

describe('describeSelection', () => {
  it('names reference items by their plane label and topology by its one-based index', () => {
    expect(describeSelection({ kind: 'reference', id: 'plane-xz' })).toBe('Front plane');
    expect(describeSelection({ kind: 'reference', id: 'origin' })).toBe('Origin');
    expect(describeSelection(face('a', 0))).toBe('Face 1');
    expect(describeSelection({ kind: 'vertex', bodyId: 'a', index: 4 })).toBe('Vertex 5');
  });
});

describe('remapSelection (keyed replace)', () => {
  const keys = {
    box: {
      faces: ['top', 'bottom', 'side', undefined],
      edges: ['e0', 'e1'],
      vertices: ['v0', undefined],
    },
  };

  it('moves a keyed face to the index that now carries its key', () => {
    const reordered = { box: { ...keys.box, faces: ['side', 'top', 'bottom', undefined] } };
    const out = remapSelection([{ kind: 'face', bodyId: 'box', index: 0, key: 'top' }], reordered);
    expect(out).toEqual([{ kind: 'face', bodyId: 'box', index: 1, key: 'top' }]);
  });

  it('drops an item without a key, and an item whose key is gone', () => {
    const list: SelectionItem[] = [
      { kind: 'face', bodyId: 'box', index: 3 },
      { kind: 'edge', bodyId: 'box', index: 0, key: 'gone' },
      { kind: 'vertex', bodyId: 'box', index: 1 },
    ];
    expect(remapSelection(list, keys)).toEqual([]);
  });

  it('drops items of a body that no longer exists, and keeps references and bodies while the body exists', () => {
    const list: SelectionItem[] = [
      { kind: 'face', bodyId: 'gone', index: 0, key: 'top' },
      { kind: 'reference', id: 'plane-yz' },
      { kind: 'body', bodyId: 'box' },
    ];
    expect(remapSelection(list, keys)).toEqual([{ kind: 'reference', id: 'plane-yz' }, { kind: 'body', bodyId: 'box' }]);
  });

  it('returns the same array when every item is unchanged, so subscribers are not woken', () => {
    const list: SelectionItem[] = [{ kind: 'edge', bodyId: 'box', index: 1, key: 'e1' }];
    expect(remapSelection(list, keys)).toBe(list);
  });

  it('remaps hover in the same way', () => {
    const hover: SelectionItem = { kind: 'vertex', bodyId: 'box', index: 0, key: 'v0' };
    expect(remapItem(hover, { box: { faces: [], edges: [], vertices: ['x', 'v0'] } })).toEqual({
      kind: 'vertex',
      bodyId: 'box',
      index: 1,
      key: 'v0',
    });
    expect(remapItem(hover, {})).toBeNull();
  });
});
