import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { ToolInfo } from '../tools/catalog';
import type { ToolKind } from '../tools/types';
import { SketchToolIcon } from './SketchIcons';

export interface SketchMethodMenuProps {
  readonly groupId: string;
  readonly groupLabel: string;
  readonly methods: readonly ToolInfo[];
  /** The method the group's main button shows. It is checked in the menu. */
  readonly current: ToolKind | null;
  readonly anchor: RefObject<HTMLButtonElement | null>;
  /** Which item takes focus when the menu opens. */
  readonly focusOn: 'pointer' | 'first' | 'last' | 'checked';
  readonly onChoose: (m: ToolInfo) => void;
  /** Closes the menu. `returnFocus` moves focus back to the trigger, as after Escape or a choice. */
  readonly onClose: (returnFocus: boolean) => void;
}

const MARGIN = 8;

/**
 * The method menu of a split button (WAI menu button pattern). It is portalled to
 * the body and placed from its trigger, so no toolbar overflow can clip it, and it
 * flips and clamps to stay inside the window. Arrow keys, Home and End move between
 * items; Escape and Tab close it and return focus to the trigger; a click outside
 * closes it.
 */
export function SketchMethodMenu({ groupId, groupLabel, methods, current, anchor, focusOn, onChoose, onClose }: SketchMethodMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Place the menu under its trigger; flip above, and clamp into the window, when it would not fit.
  useLayoutEffect(() => {
    const a = anchor.current;
    const menu = menuRef.current;
    if (!a || !menu) return;
    const r = a.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    let left = r.left;
    if (left + mw > vw - MARGIN) left = r.right - mw;
    left = Math.max(MARGIN, Math.min(left, vw - mw - MARGIN));
    let top = r.bottom + 4;
    if (top + mh > vh - MARGIN) {
      const above = r.top - mh - 4;
      top = above >= MARGIN ? above : Math.max(MARGIN, vh - mh - MARGIN);
    }
    setPos({ left, top });
  }, [anchor]);

  // The latest close handler, so the listeners below are attached once, for the life of the menu.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Focus the item the opening gesture asked for, once the menu is placed and visible (a hidden item cannot take focus).
  const focused = useRef(false);
  useEffect(() => {
    if (!pos || focused.current) return;
    focused.current = true;
    const checked = Math.max(0, methods.findIndex((m) => m.kind === current));
    const index = focusOn === 'first' ? 0 : focusOn === 'last' ? methods.length - 1 : checked;
    items.current[index]?.focus();
  }, [pos, focusOn, methods, current]);

  // A press outside the menu and its trigger closes it. The trigger handles its own press.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || anchor.current?.contains(t)) return;
      closeRef.current(false);
    };
    const onResize = () => closeRef.current(false);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [anchor]);

  const move = (to: number) => {
    const n = items.current.length;
    if (n === 0) return;
    items.current[((to % n) + n) % n]?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = items.current.indexOf(document.activeElement as HTMLButtonElement);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        move(index < 0 ? 0 : index + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        move(index < 0 ? items.current.length - 1 : index - 1);
        break;
      case 'Home':
        e.preventDefault();
        move(0);
        break;
      case 'End':
        e.preventDefault();
        move(items.current.length - 1);
        break;
      case 'Escape':
        // Stops here, so the sketch does not also treat the key as leaving the sketch.
        e.preventDefault();
        e.stopPropagation();
        onClose(true);
        break;
      case 'Tab':
        e.preventDefault();
        onClose(true);
        break;
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${groupLabel} methods`}
      className="sk-menu"
      data-testid={`sketch-menu-${groupId}`}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? 'visible' : 'hidden' }}
      onKeyDown={onKey}
    >
      {methods.map((m, i) => (
        <button
          key={m.kind}
          ref={(el) => {
            items.current[i] = el;
          }}
          type="button"
          role="menuitemradio"
          aria-checked={m.kind === current}
          tabIndex={-1}
          className="sk-menu-item"
          data-testid={`sketch-method-${m.kind}`}
          data-kind={m.kind}
          aria-keyshortcuts={m.shortcut}
          onClick={() => onChoose(m)}
        >
          <SketchToolIcon kind={m.kind} />
          <svg className="sk-menu-tick" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
            {m.kind === current ? <path d="M2 6.5 4.8 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /> : null}
          </svg>
          <span className="sk-menu-name">{m.label}</span>
          <kbd className="sk-menu-key" aria-hidden="true">{m.shortcut}</kbd>
        </button>
      ))}
    </div>,
    document.body,
  );
}
