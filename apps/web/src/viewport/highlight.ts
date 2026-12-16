import { selectionKey, type SelectionItem } from '../model/selection';
import type { BodyHighlight, HighlightState } from './body-visual';

/**
 * Turns the store's selection and hover into what each body shows. Pure, so the
 * rule "selected wins over hover" and the per-body split are unit tested.
 */

export interface HighlightResult {
  /** Per-body highlights, for bodies that have any. Other bodies show NO_HIGHLIGHT. */
  bodies: Map<string, BodyHighlight>;
  /** Keyed by selectionKey, so tests and the debug hook can read the state of any item. */
  keys: Record<string, HighlightState>;
}

export function buildHighlights(
  selection: readonly SelectionItem[],
  hover: SelectionItem | null,
  showAllVerticesFor: (bodyId: string) => boolean,
): HighlightResult {
  const keys: Record<string, HighlightState> = {};
  const items: [SelectionItem, HighlightState][] = [];
  if (hover) items.push([hover, 'hover']);
  for (const s of selection) items.push([s, 'selected']);

  const bodies = new Map<string, MutableBodyHighlight>();
  const touch = (bodyId: string): MutableBodyHighlight => {
    let b = bodies.get(bodyId);
    if (!b) {
      b = { bodyState: null, faces: new Map(), edges: new Map(), vertices: new Map() };
      bodies.set(bodyId, b);
    }
    return b;
  };

  for (const [item, state] of items) {
    const key = selectionKey(item);
    // The selected state wins over the hover state for the same item.
    if (keys[key] !== 'selected') keys[key] = state;
    switch (item.kind) {
      case 'reference':
      case 'offsetPlane':
        break;
      case 'body':
        touch(item.bodyId).bodyState = strongest(touch(item.bodyId).bodyState, state);
        break;
      case 'face':
        setStrongest(touch(item.bodyId).faces, item.index, state);
        break;
      case 'edge':
        setStrongest(touch(item.bodyId).edges, item.index, state);
        break;
      case 'vertex':
        setStrongest(touch(item.bodyId).vertices, item.index, state);
        break;
    }
  }

  const out = new Map<string, BodyHighlight>();
  for (const [bodyId, b] of bodies) {
    out.set(bodyId, { ...b, showAllVertices: showAllVerticesFor(bodyId) });
  }
  return { bodies: out, keys };
}

type MutableBodyHighlight = {
  bodyState: HighlightState | null;
  faces: Map<number, HighlightState>;
  edges: Map<number, HighlightState>;
  vertices: Map<number, HighlightState>;
};

function strongest(a: HighlightState | null, b: HighlightState): HighlightState {
  if (a === 'selected' || b === 'selected') return 'selected';
  return 'hover';
}

function setStrongest(map: Map<number, HighlightState>, index: number, state: HighlightState): void {
  const cur = map.get(index);
  map.set(index, strongest(cur ?? null, state));
}
