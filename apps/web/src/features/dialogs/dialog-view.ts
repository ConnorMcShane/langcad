// Keeps what a dialog picks from being covered by the dialog (P4-02). A dialog box sits at the top left of the viewport, so
// the part can lie under it. When a dialog opens, the view moves sideways, without turning, until the bodies are right of
// the box. The move is only made when the part would be covered. When the dialog is cancelled, the view goes back where it
// was, unless the user has moved it since. When the dialog is kept (OK), the view stays where it is.

import { activeViewport } from '../../viewport/viewport-registry';

/**
 * Moves the view clear of an open dialog box, if one is shown and the bodies are under it. The box is found by its test id
 * (the feature dialog by default). Returns true when a move began.
 */
export function clearViewOfDialog(boxTestId = 'dialog-box'): boolean {
  const box = document.querySelector<HTMLElement>(`[data-testid="${boxTestId}"]`);
  const canvas = document.querySelector<HTMLElement>('[data-testid="viewport-canvas"]');
  const vp = activeViewport();
  if (!box || !canvas || !vp) return false;
  const left = box.getBoundingClientRect().right - canvas.getBoundingClientRect().left;
  return vp.clearLeftOf(left);
}

/** A cancelled dialog: the view goes back where it was before the dialog moved it, if the user has not moved it since. */
export function restoreViewOfDialog(): boolean {
  return activeViewport()?.restoreDialogView() ?? false;
}

/** A dialog that was kept (OK): its view move stays, and a later cancel does not undo it. */
export function keepViewOfDialog(): void {
  activeViewport()?.forgetDialogView();
}
