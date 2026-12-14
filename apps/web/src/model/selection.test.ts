import { describe, expect, it } from 'vitest';
import {
  describeSelection,
  isSameSelection,
  pruneSelection,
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

describe('pruneSelection', () => {
  const counts = { box: { faces: 7, edges: 14, vertices: 10 } };

  it('drops items whose body or index no longer exists, and keeps references', () => {
    const list: SelectionItem[] = [
      face('box', 6),
      face('box', 7),
      edge('gone', 0),
      { kind: 'reference', id: 'plane-yz' },
      { kind: 'vertex', bodyId: 'box', index: 9 },
    ];
    expect(pruneSelection(list, counts)).toEqual([face('box', 6), { kind: 'reference', id: 'plane-yz' }, { kind: 'vertex', bodyId: 'box', index: 9 }]);
  });

  it('returns the same array when nothing is removed, so subscribers are not woken', () => {
    const list: SelectionItem[] = [face('box', 0)];
    expect(pruneSelection(list, counts)).toBe(list);
  });
});
