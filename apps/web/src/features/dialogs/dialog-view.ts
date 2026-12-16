// Keeps what a dialog picks from being covered by the dialog (P4-02). A dialog box sits at the top left of the viewport, so
// the part can lie under it. When a dialog opens, the view moves sideways, without turning, until the bodies are right of
// the box. The move is only made when the part would be covered.

import { activeViewport } from '../../viewport/viewport-registry';

/** Moves the view clear of the open dialog box, if one is shown and the bodies are under it. Returns true when a move began. */
export function clearViewOfDialog(): boolean {
  const box = document.querySelector<HTMLElement>('[data-testid="dialog-box"]');
  const canvas = document.querySelector<HTMLElement>('[data-testid="viewport-canvas"]');
  const vp = activeViewport();
  if (!box || !canvas || !vp) return false;
  const left = box.getBoundingClientRect().right - canvas.getBoundingClientRect().left;
  return vp.clearLeftOf(left);
}
