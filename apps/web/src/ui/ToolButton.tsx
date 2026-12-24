import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

/** Where the tooltip prefers to sit. It flips to the other side when the window has no room, and is kept inside it. */
export type TipSide = 'below' | 'below-end' | 'above' | 'left' | 'right';

export interface ToolButtonProps {
  label: string;
  /** Shown in the tooltip and on the accessible name, e.g. "F" or "Esc". */
  shortcut?: string;
  /** One sentence that says what the tool does, under its name in the tooltip. */
  help?: string;
  onActivate: () => void;
  children: ReactNode;
  /** A short visible label next to the icon. Shown only where the container has room (see feature-tree.css). */
  text?: string;
  pressed?: boolean;
  disabled?: boolean;
  tipSide?: TipSide;
  className?: string;
  testId?: string;
  /** Roving tab stop for toolbars: only the active button is 0. Omitted means the default (0). */
  tabIndex?: number;
}

/** How long the pointer or keyboard focus rests before the tooltip shows. */
export const TIP_DELAY_MS = 350;
const GAP = 6;
const EDGE = 4;

interface Placement {
  readonly left: number;
  readonly top: number;
}

/**
 * Where a tooltip of size w x h goes beside an anchor rectangle. The preferred side is used when the window has room,
 * the opposite side otherwise, and the result is clamped so that the whole tooltip stays inside the window.
 * Pure geometry; the component applies the result.
 */
export function placeTip(anchor: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>, w: number, h: number, side: TipSide, vw: number, vh: number): Placement {
  const cx = anchor.left + anchor.width / 2;
  const cy = anchor.top + anchor.height / 2;
  const endAligned = side === 'below-end';
  const horizontal = (): Placement => ({ left: endAligned ? anchor.right - w : cx - w / 2, top: 0 });
  const below = (): Placement => ({ ...horizontal(), top: anchor.bottom + GAP });
  const above = (): Placement => ({ ...horizontal(), top: anchor.top - GAP - h });
  const right = (): Placement => ({ left: anchor.right + GAP, top: cy - h / 2 });
  const leftOf = (): Placement => ({ left: anchor.left - GAP - w, top: cy - h / 2 });
  const fitsV = (p: Placement) => p.top >= EDGE && p.top + h <= vh - EDGE;
  const fitsH = (p: Placement) => p.left >= EDGE && p.left + w <= vw - EDGE;

  let p: Placement;
  if (side === 'left' || side === 'right') {
    p = side === 'right' ? right() : leftOf();
    if (!fitsH(p)) {
      const other = side === 'right' ? leftOf() : right();
      if (fitsH(other)) p = other;
    }
  } else {
    const preferAbove = side === 'above';
    p = preferAbove ? above() : below();
    if (!fitsV(p)) {
      const other = preferAbove ? below() : above();
      if (fitsV(other)) p = other;
    }
  }
  return {
    left: Math.min(Math.max(p.left, EDGE), Math.max(EDGE, vw - w - EDGE)),
    top: Math.min(Math.max(p.top, EDGE), Math.max(EDGE, vh - h - EDGE)),
  };
}

/**
 * Icon button with a tooltip. The tooltip text is always in the DOM and linked with aria-describedby, so screen
 * readers and keyboard users get the same help. The visible tooltip appears after a short rest, is placed by
 * placeTip, and is hidden when the button is clicked or the pointer or focus leaves. Positions are written to the
 * DOM directly, so hovering does not re-render React.
 */
export function ToolButton({
  label,
  shortcut,
  help,
  onActivate,
  children,
  text,
  pressed,
  disabled,
  tipSide = 'below',
  className = '',
  testId,
  tabIndex,
}: ToolButtonProps) {
  const tipId = useId();
  const hostRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set by a click: the tooltip stays hidden until the pointer leaves or the focus moves away.
  const dismissed = useRef(false);

  const clearTimer = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  const hide = () => {
    clearTimer();
    hostRef.current?.removeAttribute('data-tip-open');
  };

  const show = () => {
    if (dismissed.current || disabled) return;
    const button = buttonRef.current;
    const tip = tipRef.current;
    if (button && tip) {
      // The button can be in a second window, where the assistant is.
      const view = button.ownerDocument.defaultView ?? window;
      const p = placeTip(button.getBoundingClientRect(), tip.offsetWidth, tip.offsetHeight, tipSide, view.innerWidth, view.innerHeight);
      tip.style.left = `${p.left}px`;
      tip.style.top = `${p.top}px`;
    }
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!dismissed.current) hostRef.current?.setAttribute('data-tip-open', 'true');
    }, TIP_DELAY_MS);
  };

  // A button that becomes disabled, or unmounts, must not leave a tooltip behind.
  useEffect(() => {
    if (disabled) hide();
    return clearTimer;
    // hide and clearTimer only touch refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Escape') {
      dismissed.current = true;
      hide();
    }
  };

  return (
    <span
      ref={hostRef}
      className={`tip-host tip-${tipSide}`}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') show();
      }}
      onPointerLeave={() => {
        dismissed.current = false;
        hide();
      }}
      onFocus={(e) => {
        if ((e.target as Element).matches(':focus-visible')) show();
      }}
      onBlur={() => {
        dismissed.current = false;
        hide();
      }}
      onKeyDown={onKeyDown}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`tool-button ${text ? 'has-text' : ''} ${className}`.trim()}
        aria-label={label}
        aria-describedby={tipId}
        aria-pressed={pressed}
        disabled={disabled}
        data-testid={testId}
        tabIndex={tabIndex}
        onClick={() => {
          dismissed.current = true;
          hide();
          onActivate();
        }}
      >
        {children}
        {text ? <span className="tool-text">{text}</span> : null}
      </button>
      <span ref={tipRef} role="tooltip" id={tipId} className="tip">
        <span className="tip-name">
          {label}
          {shortcut ? <kbd>{shortcut}</kbd> : null}
        </span>
        {help ? <span className="tip-help">{help}</span> : null}
      </span>
    </span>
  );
}
