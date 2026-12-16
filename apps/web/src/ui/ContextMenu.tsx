// A small menu at a point on the screen, for right-click. Keyboard: Up and Down move, Enter chooses, Escape closes.
// It closes on a pointer press outside it, on a scroll, and when the window is resized. Focus goes back to the element
// that was focused before it opened.

import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export interface ContextMenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  readonly testId?: string;
}

export function ContextMenu({ x, y, label, items, onClose }: { x: number; y: number; label: string; items: readonly ContextMenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLUListElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  // The close handler is read through a ref, so that a re-render does not move focus again.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Keep the menu inside the window: it opens up or left when the point is near an edge.
    const left = Math.min(x, window.innerWidth - el.offsetWidth - 4);
    const top = Math.min(y, window.innerHeight - el.offsetHeight - 4);
    el.style.left = `${Math.max(4, left)}px`;
    el.style.top = `${Math.max(4, top)}px`;
  }, [x, y]);

  useEffect(() => {
    returnTo.current = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current();
    };
    const close = () => closeRef.current();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
      returnTo.current?.focus?.();
    };
    // Opened once per menu: the effect is keyed by the mounted element, not by the close handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
      buttons[next]?.focus();
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  };

  return (
    <ul className="context-menu" role="menu" aria-label={label} ref={ref} style={{ left: x, top: y }} onKeyDown={onKeyDown} data-testid="context-menu">
      {items.map((item) => (
        <li key={item.label} role="none">
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            data-testid={item.testId}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
