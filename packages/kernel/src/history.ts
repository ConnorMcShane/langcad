/**
 * Decodes occt-wasm's positional history into the contract's HistoryMapping list. Pure: it takes plain
 * number arrays, so the layouts can be unit tested without the kernel.
 *
 * Layouts (from occt-wasm 5.27.0, facade/src/kernel.cpp, appendEvolution; verified by probe):
 *   modifiedIndexed, generatedIndexed, edgeModifiedIndexed, edgeGeneratedIndexed:
 *     records of [input, position, count, kind, position, kind, position, ...]
 *     i.e. `count` (kind, position) pairs. kind is a TopAbs_ShapeEnum: 4 face, 6 edge, 7 vertex.
 *   deletedIndexed, edgeDeletedIndexed: pairs [input, position].
 *   firstShapeIndexed, lastShapeIndexed: result face positions (sweep caps).
 * Positions are 0-based in getSubShapes order (TopExp::MapShapes) for the sub-shape's kind.
 *
 * The flat hash lists are run-length encoded and their hash values are not identities, so they are not read.
 */
import type { HistoryMapping, OutAddr, SubshapeAddr, TopoType } from './contract.js';

export interface IndexedLists {
  modifiedIndexed: readonly number[];
  generatedIndexed: readonly number[];
  deletedIndexed: readonly number[];
  edgeModifiedIndexed: readonly number[];
  edgeGeneratedIndexed: readonly number[];
  edgeDeletedIndexed: readonly number[];
  firstShapeIndexed: readonly number[];
  lastShapeIndexed: readonly number[];
}

export interface DecodeInput {
  lists: IndexedLists;
  /** Face count of each input, in input order. */
  inputFaceCounts: readonly number[];
  /** Edge count of each input, in input order. */
  inputEdgeCounts: readonly number[];
  /** Per input face position: the result face position if the operation left it as it was, else -1. */
  unchangedFaces: readonly (readonly number[])[];
  /** Per input edge position: the result edge position if left as it was, else -1. */
  unchangedEdges: readonly (readonly number[])[];
  /** Maps a result position to its position in the body the caller receives (-1 when dropped). */
  remap: (kind: TopoType | 'solid', position: number) => number;
  /** Sweeps: the profile is input 0 and its face is the bottom cap. */
  sweep: boolean;
}

export interface DecodedHistory {
  mappings: HistoryMapping[];
  /** Input sub-shapes that have no relation at all. Empty means the history is complete. */
  unaccounted: SubshapeAddr[];
  /** Input sub-shapes the library reported deleted but the result still holds, or that were also modified. Dropped. */
  contradictions: SubshapeAddr[];
}

/** TopAbs_ShapeEnum values the contract expresses. Shell, compound and wire are dropped. */
const KIND_OF_ENUM: Readonly<Record<number, TopoType | 'solid'>> = { 2: 'solid', 4: 'face', 6: 'edge', 7: 'vertex' };

interface Ref {
  kind: TopoType | 'solid';
  position: number;
}

interface Record_ {
  input: number;
  position: number;
  refs: Ref[];
}

/** Decode `[input, position, count, (kind, position) * count]` records. Kinds outside the contract are dropped. */
function decodeRecords(list: readonly number[]): Record_[] {
  const out: Record_[] = [];
  for (let i = 0; i < list.length; ) {
    const input = list[i]!;
    const position = list[i + 1]!;
    const count = list[i + 2]!;
    if (count < 0 || i + 3 + 2 * count > list.length) {
      throw new Error(`history record at ${i} claims ${count} pairs but the list ends first`);
    }
    const refs: Ref[] = [];
    for (let j = 0; j < count; j++) {
      const kind = KIND_OF_ENUM[list[i + 3 + 2 * j]!];
      if (kind) refs.push({ kind, position: list[i + 4 + 2 * j]! });
    }
    out.push({ input, position, refs });
    i += 3 + 2 * count;
  }
  return out;
}

/** Decode `[input, position]` pairs. */
function decodePairs(list: readonly number[]): { input: number; position: number }[] {
  if (list.length % 2 !== 0) throw new Error('history pair list has an odd length');
  const out: { input: number; position: number }[] = [];
  for (let i = 0; i < list.length; i += 2) out.push({ input: list[i]!, position: list[i + 1]! });
  return out;
}

export function decodeHistory(input: DecodeInput): DecodedHistory {
  const { lists, remap } = input;
  const mappings: HistoryMapping[] = [];
  /** Input sub-shapes with a same, modified or generated relation (or a deleted one that was kept). */
  const accounted = new Set<string>();
  /** Input sub-shapes with a modified relation. */
  const modified = new Set<string>();
  const key = (kind: TopoType, i: number, p: number) => `${kind}:${i}:${p}`;

  const push = (relation: HistoryMapping['relation'], kind: TopoType, i: number, p: number, to: OutAddr[]) => {
    if (to.length === 0) return;
    mappings.push({ relation, from: { input: i, kind, index: p }, to });
    accounted.add(key(kind, i, p));
    if (relation === 'modified') modified.add(key(kind, i, p));
  };

  // Same: unchanged sub-shapes, from the library's own IsSame-based lookup.
  input.unchangedFaces.forEach((row, i) =>
    row.forEach((r, p) => {
      if (r >= 0) {
        const to = remap('face', r);
        if (to >= 0) push('same', 'face', i, p, [{ kind: 'face', index: to }]);
      }
    }),
  );
  input.unchangedEdges.forEach((row, i) =>
    row.forEach((r, p) => {
      if (r >= 0) {
        const to = remap('edge', r);
        if (to >= 0) push('same', 'edge', i, p, [{ kind: 'edge', index: to }]);
      }
    }),
  );

  const mapRefs = (refs: Ref[]): OutAddr[] =>
    refs
      .map((r) => ({ kind: r.kind, index: remap(r.kind, r.position) }))
      .filter((r): r is OutAddr => r.index >= 0);

  // Modified: one input sub-shape became one or more result sub-shapes (a split gives several).
  for (const r of decodeRecords(lists.modifiedIndexed)) push('modified', 'face', r.input, r.position, mapRefs(r.refs));
  for (const r of decodeRecords(lists.edgeModifiedIndexed)) push('modified', 'edge', r.input, r.position, mapRefs(r.refs));
  // Generated: new result sub-shapes made from the input. For a boolean these are section edges and vertices.
  for (const r of decodeRecords(lists.generatedIndexed)) push('generated', 'face', r.input, r.position, mapRefs(r.refs));
  for (const r of decodeRecords(lists.edgeGeneratedIndexed)) push('generated', 'edge', r.input, r.position, mapRefs(r.refs));

  if (input.sweep) {
    // The library names the caps of a sweep directly. The profile (input 0 face 0) becomes the first cap.
    const first = lists.firstShapeIndexed.map((p) => remap('face', p)).filter((p) => p >= 0);
    const last = lists.lastShapeIndexed.map((p) => remap('face', p)).filter((p) => p >= 0);
    if (first.length > 0) push('modified', 'face', 0, 0, first.map((p) => ({ kind: 'face' as const, index: p })));
    if (last.length > 0) push('generated', 'face', 0, 0, last.map((p) => ({ kind: 'face' as const, index: p })));
  }

  // Deleted. The library's IsDeleted is not reliable for edges: OCCT's BRepFilletAPI_MakeFillet::IsDeleted is
  // !(faceMap.Contains(F) || IsSplit(F)), and its face map holds faces only, so every edge the builder did not
  // split reads as deleted, including edges that are still in the result. So a deleted claim is kept only when
  // the sub-shape is absent from the result (no IsSame match) and has no modified relation. Claims that
  // contradict the result are dropped and listed in `contradictions`, so they never count as accounted.
  const contradictions: SubshapeAddr[] = [];
  const deletedClaims: { kind: TopoType; i: number; p: number }[] = [
    ...decodePairs(lists.deletedIndexed).map((p) => ({ kind: 'face' as const, i: p.input, p: p.position })),
    ...decodePairs(lists.edgeDeletedIndexed).map((p) => ({ kind: 'edge' as const, i: p.input, p: p.position })),
  ];
  for (const c of deletedClaims) {
    const unchanged = (c.kind === 'face' ? input.unchangedFaces : input.unchangedEdges)[c.i]?.[c.p] ?? -1;
    if (unchanged >= 0 || modified.has(key(c.kind, c.i, c.p))) {
      contradictions.push({ input: c.i, kind: c.kind, index: c.p });
      continue;
    }
    mappings.push({ relation: 'deleted', from: { input: c.i, kind: c.kind, index: c.p }, to: [] });
    accounted.add(key(c.kind, c.i, c.p));
  }

  const unaccounted: SubshapeAddr[] = [];
  input.inputFaceCounts.forEach((n, i) => {
    for (let p = 0; p < n; p++) if (!accounted.has(key('face', i, p))) unaccounted.push({ input: i, kind: 'face', index: p });
  });
  input.inputEdgeCounts.forEach((n, i) => {
    for (let p = 0; p < n; p++) if (!accounted.has(key('edge', i, p))) unaccounted.push({ input: i, kind: 'edge', index: p });
  });
  return { mappings, unaccounted, contradictions };
}
