import { findReferencePlane, ORIGIN_ID, type ReferenceId } from './reference-geometry';

/** Stable keys of one body's topology. Mirrors viewport TopologyKeys, kept here so the model has no viewport import. */
export interface TopologyKeys {
  faces: readonly (string | undefined)[];
  edges: readonly (string | undefined)[];
  vertices: readonly (string | undefined)[];
}

/**
 * A selectable thing. Reference items (origin and planes) keep their stable
 * ids. Body topology is addressed by the body's stable id plus the topology
 * index of the face, edge or vertex. Triangle and segment indices never appear
 * here: the viewport maps them to topology indices by range lookup.
 *
 * `key` is the topology item's stable key from the display mesh, when it has
 * one. A replace of the body re-finds the item by key, because its index can
 * change. An item without a key is dropped on replace. Equality ignores the key.
 */
/**
 * A picked edge or face of a dialog's input body. The key is the stable topology key, so the pick still means the same
 * edge after the preview has consumed it. The index is valid only while the input body is shown.
 */
export interface TopoPick {
  readonly kind: 'edge' | 'face';
  readonly bodyId: string;
  readonly index: number;
  readonly key: string;
}

export type SelectionItem =
  | { kind: 'reference'; id: ReferenceId }
  /** An offset plane (a reference plane feature), picked in the view. Keyed by its feature id, which stays stable. */
  | { kind: 'offsetPlane'; featureId: string }
  | { kind: 'body'; bodyId: string }
  | { kind: 'face'; bodyId: string; index: number; key?: string | undefined }
  | { kind: 'edge'; bodyId: string; index: number; key?: string | undefined }
  | { kind: 'vertex'; bodyId: string; index: number; key?: string | undefined };

export type SelectionKind = SelectionItem['kind'];
/** Kinds that the selection filter can switch off. References are not filtered. */
export type FilterKind = Exclude<SelectionKind, 'reference' | 'offsetPlane'>;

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
    case 'offsetPlane':
      return `plane:${item.featureId}`;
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
export function describeSelection(
  item: SelectionItem,
  bodyName?: (bodyId: string) => string,
  planeName?: (featureId: string) => string | undefined,
): string {
  switch (item.kind) {
    case 'offsetPlane':
      return planeName?.(item.featureId) ?? 'Offset plane';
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

/**
 * Re-points selection and hover items at a body's current topology after it
 * changed. An item with a key moves to the index that carries the same key. An
 * item without a key, or whose key is gone, is dropped. Body and reference items
 * are kept while their body exists. Returns the same array when nothing changed,
 * so store subscribers are not woken.
 */
export function remapSelection(
  list: readonly SelectionItem[],
  keys: Readonly<Record<string, TopologyKeys | undefined>>,
): SelectionItem[] {
  const out: SelectionItem[] = [];
  let changed = false;
  for (const item of list) {
    const next = remapItem(item, keys);
    if (next !== item) changed = true;
    if (next) out.push(next);
  }
  return changed ? out : (list as SelectionItem[]);
}

/** Remaps one item. Returns the same object when it is unchanged, or null when it is dropped. */
export function remapItem(
  item: SelectionItem,
  keys: Readonly<Record<string, TopologyKeys | undefined>>,
): SelectionItem | null {
  if (item.kind === 'reference' || item.kind === 'offsetPlane') return item;
  const body = keys[item.bodyId];
  if (!body) return null;
  if (item.kind === 'body') return item;
  if (item.key === undefined) return null;
  const table = item.kind === 'face' ? body.faces : item.kind === 'edge' ? body.edges : body.vertices;
  if (table[item.index] === item.key) return item;
  const index = table.indexOf(item.key);
  if (index < 0) return null;
  return { ...item, index };
}
