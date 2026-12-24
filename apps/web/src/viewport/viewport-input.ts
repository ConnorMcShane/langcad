/** Movement, in CSS pixels, before a press counts as a drag rather than a click. */
export const CLICK_SLOP_PX = 4;

export interface ViewportInputHandlers {
  orbit(dxPx: number, dyPx: number): void;
  pan(dxPx: number, dyPx: number): void;
  zoom(deltaY: number, xPx: number, yPx: number): void;
  /** A left click without drag. `additive` is true when Shift is held (multi-select). */
  click(xPx: number, yPx: number, additive: boolean): void;
  hover(xPx: number, yPx: number): void;
  leave(): void;
  dragStateChanged(dragging: boolean): void;
  /**
   * Optional. A left drag begins here. Return what follows the pointer to move the thing under it instead of the view, or null.
   * It is called once more when the button is let go, with `done`.
   */
  grab?(xPx: number, yPx: number): Follow | null;
  /**
   * Optional. Return true to take the event for another controller (the sketch
   * while it draws). Taken events are not used for orbit, pan, click or hover.
   */
  intercept?(kind: 'down' | 'move' | 'up', e: PointerEvent): boolean;
}

/** Follows the pointer. `done`: the button was let go here. */
export type Follow = (xPx: number, yPx: number, done?: boolean) => void;

interface Drag {
  pointerId: number;
  button: number;
  shift: boolean;
  mode: 'orbit' | 'pan';
  lastX: number;
  lastY: number;
  startX: number;
  startY: number;
  moved: boolean;
  /** A part that is dragged, instead of the view. */
  follow: Follow | null;
}

/**
 * Translates browser pointer and wheel events into viewport intents.
 * Left drag orbits, or moves the part under it when that part can move. Middle or right drag, or Shift with left, pans.
 * A left press and release without much movement is a click. Shift makes it additive.
 */
export class ViewportInput {
  private drag: Drag | null = null;
  private disposed = false;

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.disposed) return;
    if (this.handlers.intercept?.('down', e)) return;
    const mode: Drag['mode'] | null =
      e.button === 0 && !e.shiftKey ? 'orbit' : e.button === 1 || e.button === 2 || e.shiftKey ? 'pan' : null;
    if (!mode) return;
    leaveText();
    this.drag = {
      pointerId: e.pointerId,
      button: e.button,
      shift: e.shiftKey,
      mode,
      lastX: e.clientX,
      lastY: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      follow: null,
    };
    this.el.setPointerCapture(e.pointerId);
    this.handlers.dragStateChanged(true);
    e.preventDefault();
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.disposed) return;
    if (this.handlers.intercept?.('move', e)) return;
    const drag = this.drag;
    if (!drag || drag.pointerId !== e.pointerId) {
      const p = this.local(e);
      this.handlers.hover(p.x, p.y);
      return;
    }
    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > CLICK_SLOP_PX) {
      drag.moved = true;
      if (drag.mode === 'orbit') {
        const from = this.local({ clientX: drag.startX, clientY: drag.startY });
        drag.follow = this.handlers.grab?.(from.x, from.y) ?? null;
      }
    }
    if (!drag.moved) return;
    if (drag.follow) {
      const p = this.local(e);
      drag.follow(p.x, p.y);
      return;
    }
    if (drag.mode === 'orbit') this.handlers.orbit(dx, dy);
    else this.handlers.pan(dx, dy);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (this.handlers.intercept?.('up', e)) return;
    const drag = this.drag;
    if (!drag || drag.pointerId !== e.pointerId) return;
    this.drag = null;
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
    this.handlers.dragStateChanged(false);
    if (drag.follow) {
      // A press that the browser takes away has no place of its own.
      const p = this.local(e.type === 'pointercancel' ? { clientX: drag.lastX, clientY: drag.lastY } : e);
      drag.follow(p.x, p.y, true);
    }
    // A left press and release without drag is a click, with or without Shift (Shift-drag pans, Shift-click adds).
    if (!drag.moved && drag.button === 0) {
      const p = this.local(e);
      this.handlers.click(p.x, p.y, drag.shift);
    }
  };

  /** Pointer position relative to the canvas, in CSS pixels. */
  private local(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = this.el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private readonly onPointerLeave = (): void => {
    if (!this.drag) this.handlers.leave();
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.disposed) return;
    e.preventDefault();
    const p = this.local(e);
    this.handlers.zoom(normaliseWheel(e), p.x, p.y);
  };

  private readonly onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  constructor(
    private readonly el: HTMLElement,
    private readonly handlers: ViewportInputHandlers,
  ) {
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('pointerleave', this.onPointerLeave);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', this.onContextMenu);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.el.removeEventListener('pointerdown', this.onPointerDown);
    this.el.removeEventListener('pointermove', this.onPointerMove);
    this.el.removeEventListener('pointerup', this.onPointerUp);
    this.el.removeEventListener('pointercancel', this.onPointerUp);
    this.el.removeEventListener('pointerleave', this.onPointerLeave);
    this.el.removeEventListener('wheel', this.onWheel);
    this.el.removeEventListener('contextmenu', this.onContextMenu);
    this.drag = null;
  }
}

/**
 * A press here keeps the browser from moving the focus, so a text box would go on taking the keys that are meant for the view. Only
 * the large ones, the program and the chat: a box of a dialog stays in use while something is picked for it.
 */
function leaveText(): void {
  const at = document.activeElement;
  if (at instanceof HTMLElement && (at instanceof HTMLTextAreaElement || at.isContentEditable)) at.blur();
}

/** Converts a wheel event to a vertical delta in pixels, whatever the device reports. */
function normaliseWheel(e: WheelEvent): number {
  if (e.deltaMode === 1) return e.deltaY * 16;
  if (e.deltaMode === 2) return e.deltaY * 800;
  return e.deltaY;
}
