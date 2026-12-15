/**
 * The history decoder on hand-written library lists. No kernel is run: these pin the rules that decide
 * whether a `deleted` claim from the library counts.
 */
import { describe, it, expect } from 'vitest';
import { decodeHistory, type DecodeInput, type IndexedLists } from '../src/history.js';

function lists(partial: Partial<IndexedLists> = {}): IndexedLists {
  return {
    modifiedIndexed: [],
    generatedIndexed: [],
    deletedIndexed: [],
    edgeModifiedIndexed: [],
    edgeGeneratedIndexed: [],
    edgeDeletedIndexed: [],
    firstShapeIndexed: [],
    lastShapeIndexed: [],
    ...partial,
  };
}

/** One input with 1 face and 3 edges. Result positions: unchanged edges are given per input edge (-1 = absent). */
type Over = Omit<Partial<DecodeInput>, 'lists' | 'unchangedEdges'> & { lists?: Partial<IndexedLists>; unchangedEdges?: number[] };

function input(over: Over): DecodeInput {
  const { lists: l, unchangedEdges, ...rest } = over;
  return {
    lists: lists(l),
    inputFaceCounts: [1],
    inputEdgeCounts: [3],
    unchangedFaces: [[-1]],
    unchangedEdges: [unchangedEdges ?? [-1, -1, -1]],
    remap: (_kind, p) => p,
    sweep: false,
    ...rest,
  };
}

describe('deleted claims from the library', () => {
  it('a deleted edge that the result still holds unchanged is a contradiction: dropped, and not accounted', () => {
    // Edge 0 is "deleted" by the library, but IsSame finds it in the result at position 4. The remap drops
    // position 4 (say, a body the caller does not receive), so the unchanged relation cannot be written.
    const d = decodeHistory({
      ...input({ lists: { edgeDeletedIndexed: [0, 0] }, unchangedEdges: [4, -1, -1] }),
      remap: (kind, p) => (kind === 'edge' && p === 4 ? -1 : p),
    });
    expect(d.mappings.some((m) => m.relation === 'deleted')).toBe(false);
    expect(d.contradictions).toEqual([{ input: 0, kind: 'edge', index: 0 }]);
    // The bad deleted claim was its only claim, so the completeness check reports the gap. It is not hidden.
    expect(d.unaccounted).toContainEqual({ input: 0, kind: 'edge', index: 0 });
  });

  it('a deleted edge that is also modified keeps the modified relation and drops the deleted one', () => {
    const d = decodeHistory(
      input({
        lists: { edgeDeletedIndexed: [0, 1], edgeModifiedIndexed: [0, 1, 1, 6, 2] },
        unchangedEdges: [-1, -1, -1],
      }),
    );
    expect(d.mappings.filter((m) => m.from.index === 1 && m.from.kind === 'edge').map((m) => m.relation)).toEqual(['modified']);
    expect(d.contradictions).toContainEqual({ input: 0, kind: 'edge', index: 1 });
    expect(d.unaccounted).not.toContainEqual({ input: 0, kind: 'edge', index: 1 });
  });

  it('a deleted edge absent from the result with no other relation is kept as deleted and accounted', () => {
    const d = decodeHistory(input({ lists: { edgeDeletedIndexed: [0, 2] }, unchangedEdges: [-1, -1, -1] }));
    expect(d.mappings).toEqual([{ relation: 'deleted', from: { input: 0, kind: 'edge', index: 2 }, to: [] }]);
    expect(d.contradictions).toEqual([]);
    // Face 0 and edges 0 and 1 have no relation in this list, so they are unaccounted; edge 2 is accounted.
    expect(d.unaccounted.map((u) => `${u.kind}${u.index}`)).toEqual(['face0', 'edge0', 'edge1']);
  });

  it('a generated edge that is also deleted is kept as both: the edge really is gone and its new face came from it', () => {
    // Edge 1 was filleted: the library generates a face from it and reports it deleted.
    const d = decodeHistory(
      input({
        lists: { edgeGeneratedIndexed: [0, 1, 1, 4, 0], edgeDeletedIndexed: [0, 1] },
        unchangedEdges: [0, -1, 2],
      }),
    );
    const rels = d.mappings.filter((m) => m.from.index === 1).map((m) => m.relation).sort();
    expect(rels).toEqual(['deleted', 'generated']);
    expect(d.contradictions).toEqual([]);
  });

  it('a deleted face that the result still holds is a contradiction too', () => {
    const d = decodeHistory({
      ...input({}),
      lists: lists({ deletedIndexed: [0, 0] }),
      inputFaceCounts: [1],
      unchangedFaces: [[2]],
    });
    expect(d.mappings.some((m) => m.relation === 'deleted' && m.from.kind === 'face')).toBe(false);
    expect(d.contradictions).toContainEqual({ input: 0, kind: 'face', index: 0 });
  });
});
