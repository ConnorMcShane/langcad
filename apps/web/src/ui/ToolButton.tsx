import { useId, type ReactNode } from 'react';

/** Where the tooltip sits. 'below-end' aligns its right edge with the button, for controls at the window edge. */
export type TipSide = 'below' | 'below-end' | 'above' | 'left' | 'right';

export interface ToolButtonProps {
  label: string;
  /** Shown in the tooltip and on the accessible name, e.g. "F" or "Esc". */
  shortcut?: string;
  onActivate: () => void;
  children: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  tipSide?: TipSide;
  className?: string;
  testId?: string;
}

/**
 * Icon button with a CSS tooltip. The tooltip is always in the DOM and linked
 * with aria-describedby, so screen readers and keyboard users get the same help.
 */
export function ToolButton({
  label,
  shortcut,
  onActivate,
  children,
  pressed,
  disabled,
  tipSide = 'below',
  className = '',
  testId,
}: ToolButtonProps) {
  const tipId = useId();
  return (
    <span className={`tip-host tip-${tipSide}`}>
      <button
        type="button"
        className={`tool-button ${className}`.trim()}
        aria-label={label}
        aria-describedby={tipId}
        aria-pressed={pressed}
        disabled={disabled}
        data-testid={testId}
        onClick={onActivate}
      >
        {children}
      </button>
      <span role="tooltip" id={tipId} className="tip">
        {label}
        {shortcut ? <kbd>{shortcut}</kbd> : null}
      </span>
    </span>
  );
}
