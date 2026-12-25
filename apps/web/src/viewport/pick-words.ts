// What the 3D view says when a click hits the wrong kind of thing.

import type { SelectionItem } from '../model/selection';

/**
 * The 3D viewport. It is plain Three.js in a non-React class. It renders on
 * demand: a frame is drawn only after a camera, selection, hover, section or
 * theme change, or while a view transition runs. Bodies come from the body
 * catalog, and each body is added, replaced or removed on its own. Call
 * dispose() to release everything.
 */

const PICK_WORDS: Record<SelectionItem['kind'], string> = {
  face: 'a face',
  edge: 'an edge',
  vertex: 'a vertex',
  body: 'a body',
  reference: 'a plane',
  offsetPlane: 'a plane',
};

/** The status line text for a click that hit the wrong kind of item while a dialog waits for picks. */
export function pickRefusalText(want: 'edge' | 'face', got: SelectionItem['kind']): string {
  const wanted = want === 'face' ? 'a flat face' : 'an edge';
  return `That is ${PICK_WORDS[got]}. Pick ${wanted} of the part.`;
}
