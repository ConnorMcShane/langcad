import { useEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { TOOL_GROUPS, methodsOf, toolInfo, type ToolGroupId, type ToolInfo, type ToolGroupInfo } from '../tools/catalog';
import type { ToolKind } from '../tools/types';
import type { SketchMode } from '../interaction/session';
import { SketchChevron, SketchToolIcon } from './SketchIcons';
import { SketchMethodMenu } from './SketchMethodMenu';

export interface SketchToolbarProps {
  readonly mode: SketchMode;
  readonly onPick: (info: ToolInfo) => void;
  readonly disabled?: boolean;
}

/**
 * The method each group last used, for the session. A split button starts with
 * it, and shows its icon. Module state, so it survives the toolbar remounting.
 */
const lastMethod = new Map<ToolGroupId, ToolKind>();

/** The method a group's main button starts with: the last one used, else the group's first. */
export function startMethod(group: ToolGroupId): ToolInfo {
  const methods = methodsOf(group);
  const kind = lastMethod.get(group);
  const found = kind ? methods.find((m) => m.kind === kind) : undefined;
  return found ?? methods[0]!;
}

/**
 * Tool strip for the sketcher. A group with one method is a plain button. A group
 * with more is a split button: the main part starts the last method used, and the
 * arrow opens a menu of its methods. Toolbar items are one tab stop, moved with
 * the arrow keys.
 */
export function SketchToolbar({ mode, onPick, disabled = false }: SketchToolbarProps) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [stop, setStop] = useState<string>(() => TOOL_GROUPS[0]?.id ?? '');
  const rootRef = useRef<HTMLDivElement>(null);

  // Remember the method in use, whichever way it was chosen (menu, button or key).
  useEffect(() => {
    if (mode === 'select') return;
    const info = toolInfo(mode);
    if (lastMethod.get(info.group) !== info.kind) {
      lastMethod.set(info.group, info.kind);
      bump();
    }
  }, [mode]);

  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // Keys in a menu belong to the menu, which is portalled but still reports through React.
    if (!rootRef.current?.contains(e.target as Node)) return;
    const items = Array.from(rootRef.current.querySelectorAll<HTMLElement>('[data-roving]:not(:disabled)'));
    if (items.length === 0) return;
    const current = items.indexOf(e.target as HTMLElement);
    if (current < 0) return;
    let next: number | null = null;
    switch (e.key) {
      case 'ArrowRight':
        next = (current + 1) % items.length;
        break;
      case 'ArrowLeft':
        next = (current - 1 + items.length) % items.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = items.length - 1;
        break;
    }
    if (next === null) return;
    e.preventDefault();
    const target = items[next]!;
    const id = target.dataset.rovingId ?? '';
    setStop(id);
    target.focus();
  };

  return (
    <div
      ref={rootRef}
      className="sk-toolbar"
      role="toolbar"
      aria-label="Sketch tools"
      aria-orientation="horizontal"
      data-testid="sketch-toolbar"
      onKeyDown={onRootKey}
    >
      {TOOL_GROUPS.map((group, i) => (
        <span key={group.id} className="sk-group" style={{ display: 'contents' }}>
          {i > 0 && TOOL_GROUPS[i - 1]!.section !== group.section ? <span className="sk-sep" aria-hidden="true" /> : null}
          <ToolGroupControl
            group={group}
            mode={mode}
            disabled={disabled}
            onPick={onPick}
            stop={stop}
            setStop={setStop}
          />
        </span>
      ))}
    </div>
  );
}

interface GroupControlProps {
  readonly group: ToolGroupInfo;
  readonly mode: SketchMode;
  readonly disabled: boolean;
  readonly onPick: (info: ToolInfo) => void;
  readonly stop: string;
  readonly setStop: (id: string) => void;
}

function ToolGroupControl({ group, mode, disabled, onPick, stop, setStop }: GroupControlProps) {
  const methods = methodsOf(group.id);
  const current = startMethod(group.id);
  const active = mode !== 'select' && toolInfo(mode).group === group.id;
  const [open, setOpen] = useState(false);
  const [openedBy, setOpenedBy] = useState<'pointer' | 'first' | 'last' | 'checked'>('pointer');
  const arrowRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);

  // A plain button: one method, no menu.
  if (methods.length === 1) {
    const m = methods[0]!;
    return (
      <span className="tip-host tip-below">
        <button
          type="button"
          className="sk-tool"
          aria-label={m.label}
          aria-keyshortcuts={m.shortcut}
          aria-pressed={mode === m.kind}
          aria-describedby={`sk-tip-${m.kind}`}
          disabled={disabled}
          data-testid={`sketch-tool-${m.kind}`}
          data-roving="true"
          data-roving-id={m.group}
          tabIndex={stop === m.group ? 0 : -1}
          onFocus={() => setStop(m.group)}
          onClick={() => onPick(m)}
        >
          <SketchToolIcon kind={m.kind} />
          <span className="sk-tool-text">{m.short}</span>
        </button>
        <span role="tooltip" id={`sk-tip-${m.kind}`} className="tip">
          {m.label}
          <kbd>{m.shortcut}</kbd>
        </span>
      </span>
    );
  }

  const choose = (m: ToolInfo) => {
    setOpen(false);
    onPick(m);
    arrowRef.current?.focus();
  };

  const openMenu = (by: 'pointer' | 'first' | 'last' | 'checked') => {
    if (disabled) return;
    setOpenedBy(by);
    setOpen(true);
  };

  const onMainKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      openMenu('checked');
    } else if (e.key === 'Escape' && open) {
      // With the menu open and focus here, Escape closes the menu, not the sketch.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  // Enter and Space on the arrow open the menu through its click; the arrow keys open it on the first or last item.
  const onArrowKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      openMenu('first');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      openMenu('last');
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  const tipId = `sk-tip-group-${group.id}`;
  return (
    <span className="sk-split" data-testid={`sketch-group-${group.id}`} data-group={group.id}>
      <span className="tip-host tip-below">
        <button
          ref={mainRef}
          type="button"
          className="sk-tool sk-tool-main"
          aria-label={current.label}
          aria-keyshortcuts={current.shortcut}
          aria-describedby={tipId}
          aria-pressed={active}
          disabled={disabled}
          data-testid={`sketch-group-${group.id}-main`}
          data-kind={current.kind}
          data-roving="true"
          data-roving-id={group.id}
          tabIndex={stop === group.id ? 0 : -1}
          onFocus={() => setStop(group.id)}
          onClick={() => onPick(current)}
          onKeyDown={onMainKey}
        >
          <SketchToolIcon kind={current.kind} />
          <span className="sk-tool-text">{current.short}</span>
        </button>
        <span role="tooltip" id={tipId} className="tip">
          {group.label}: {current.label}
          <kbd>{current.shortcut}</kbd>
        </span>
      </span>
      <button
        ref={arrowRef}
        type="button"
        className="sk-tool sk-tool-arrow"
        aria-label={`${group.label} methods`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        data-testid={`sketch-group-${group.id}-menu`}
        data-roving="true"
        data-roving-id={`${group.id}:menu`}
        tabIndex={stop === `${group.id}:menu` ? 0 : -1}
        onFocus={() => setStop(`${group.id}:menu`)}
        onClick={() => (open ? setOpen(false) : openMenu('pointer'))}
        onKeyDown={onArrowKey}
      >
        <SketchChevron />
      </button>
      {open ? (
        <SketchMethodMenu
          groupId={group.id}
          groupLabel={group.label}
          methods={methods}
          current={current.kind}
          anchor={arrowRef}
          focusOn={openedBy}
          onChoose={choose}
          onClose={(returnFocus) => {
            setOpen(false);
            if (returnFocus) arrowRef.current?.focus();
          }}
        />
      ) : null}
    </span>
  );
}
