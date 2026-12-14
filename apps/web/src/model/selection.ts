import { findReferencePlane, ORIGIN_ID, type ReferenceId } from './reference-geometry';

/**
 * A selectable thing. Reference items (origin and planes) keep their stable
 * ids. Body topology is addressed by the body's stable id plus the topology
 * index of the face, edge or vertex. Triangle and segment indices never appear
 * here: the viewport maps them to topology indices by range lookup.
 */
export type SelectionItem =
  | { kind: 'reference'; id: ReferenceId }
  | { kind: 'body'; bodyId: string }
  | { kind: 'face'; bodyId: string; index: number }
  | { kind: 'edge'; bodyId: string; index: number }
  | { kind: 'vertex'; bodyId: string; index: number };

export type SelectionKind = SelectionItem['kind'];
/** Kinds that the selection filter can switch off. References are not filtered. */
export type FilterKind = Exclude<SelectionKind, 'reference'>;

/** Which kinds the viewport may pick. Vertex and edge win over faces when both are enabled. */
export interface SelectionFilter {
  face: boolean;
  edge: boolean;
  vertex: boolean;
  body: boolean;
}

export const ALL_FILTERS_ON: SelectionFilter = { face: true, edge: true, vertex: true, body: true };

/** Stable string form, used as the key of highlight maps and in tests. */
export function selectionKey(item: SelectionItem): string {
  switch (item.kind) {
    case 'reference':
      return item.id;
    case 'body':
      return `body:${item.bodyId}`;
    case 'face':
      return `face:${item.bodyId}:${item.index}`;
    case 'edge':
      return `edge:${item.bodyId}:${item.index}`;
    case 'vertex':
      return `vertex:${item.bodyId}:${item.index}`;
  }
}

export function isSameSelection(a: SelectionItem, b: SelectionItem): boolean {
  return selectionKey(a) === selectionKey(b);
}

/** Adds the item if absent, removes it if present. Returns a new array. */
export function toggleSelection(list: readonly SelectionItem[], item: SelectionItem): SelectionItem[] {
  return list.some((s) => isSameSelection(s, item))
    ? list.filter((s) => !isSameSelection(s, item))
    : [...list, item];
}

/** Human-readable name for a selection item, e.g. "Top plane" or "Face 3 of Box". */
export function describeSelection(item: SelectionItem, bodyName?: (bodyId: string) => string): string {
  switch (item.kind) {
    case 'reference': {
      if (item.id === ORIGIN_ID) return 'Origin';
      const plane = findReferencePlane(item.id);
      return plane ? `${plane.label} plane` : 'Missing reference';
    }
    case 'body':
      return bodyName ? bodyName(item.bodyId) : `Body ${item.bodyId}`;
    case 'face':
      return `Face ${item.index + 1}`;
    case 'edge':
      return `Edge ${item.index + 1}`;
    case 'vertex':
      return `Vertex ${item.index + 1}`;
  }
}

/** Minimal view of a body's topology counts, used to drop selections that no longer exist. */
export interface BodyTopologyCounts {
  faces: number;
  edges: number;
  vertices: number;
}

/**
 * Removes selection items that refer to bodies or topology indices which no
 * longer exist, for example after a body is replaced with fewer faces. Returns
 * the same array when nothing changed, so store subscribers are not woken.
 */
export function pruneSelection(
  list: readonly SelectionItem[],
  bodies: Readonly<Record<string, BodyTopologyCounts>>,
): SelectionItem[] {
  const kept = list.filter((item) => {
    if (item.kind === 'reference') return true;
    const counts = bodies[item.bodyId];
    if (!counts) return false;
    if (item.kind === 'body') return true;
    if (item.kind === 'face') return item.index < counts.faces;
    if (item.kind === 'edge') return item.index < counts.edges;
    return item.index < counts.vertices;
  });
  return kept.length === list.length ? (list as SelectionItem[]) : kept;
}

