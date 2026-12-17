import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { TOOL_GROUPS, methodsOf, toolInfo, type ToolGroupId, type ToolGroupInfo, type ToolInfo } from '../tools/catalog';
import type { ToolKind } from '../tools/types';
import type { SketchMode } from '../interaction/session';
import { SketchChevron, SketchToolIcon } from './SketchIcons';
import { SketchMethodMenu } from './SketchMethodMenu';
import { hiddenByFit } from './overflow';

export interface SketchToolbarProps {
  readonly mode: SketchMode;
  readonly onPick: (info: ToolInfo) => void;
  readonly disabled?: boolean;
  /** Whether constraint symbols are shown. When `onToggleSymbols` is given, a toggle is shown at the end. */
  readonly symbolsShown?: boolean;
  readonly onToggleSymbols?: (shown: boolean) => void;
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

/** Below this width of the toolbar's content, the labels under the icons go. Matches the CSS container query. */
const COMPACT_WIDTH = 700;
/** Used for the More button until it has been measured. */
const MORE_WIDTH_GUESS = 52;
/** The gap the row puts between its items (see .sk-toolbar). Counted once per item in the fit. */
const ITEM_GAP = 2;
/**
 * The order in which groups move into More when the row is too narrow: the first leaves first. The drawing groups leave last,
 * so a narrow row keeps them. At 1024 px only Slot and Point leave, so Dimension and Constraints stay on the row.
 */
const LEAVE_FIRST = ['slot', 'point', 'construction', 'polygon', 'offset', 'mirror', 'pattern', 'corner', 'modify', 'dimension', 'constraints', 'line', 'rectangle', 'circle', 'arc'];

/**
 * Tool strip for the sketcher. A group with one method is a plain button. A group
 * with more is a split button: the main part starts the last method used, and the
 * arrow opens a menu of its methods. Groups that do not fit move into a More menu,
 * so nothing is cut off. Toolbar items are one tab stop, moved with the arrow keys.
 */
export function SketchToolbar({ mode, onPick, disabled = false, symbolsShown = true, onToggleSymbols }: SketchToolbarProps) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [stop, setStop] = useState<string>(() => TOOL_GROUPS[0]?.id ?? '');
  const [hiddenIds, setHiddenIds] = useState<readonly string[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
    const widths = useRef(new Map<string, number>());

  // Remember the method in use, whichever way it was chosen (menu, button or key).
  useEffect(() => {
    if (mode === 'select') return;
    const info = toolInfo(mode);
    if (lastMethod.get(info.group) !== info.kind) {
      lastMethod.set(info.group, info.kind);
      bump();
    }
  }, [mode]);

  // Fit the groups to the row. Widths are measured where groups are shown and kept, so a group moved into the More menu keeps its size.
  // The fit runs when the row is laid out (mount, a change of mode or of the symbols toggle, a resize), and not after every render:
  // a fit that set state on each render could re-render the row without end. State is set only when the hidden set changes.
  const fit = (): void => {
    const root = rootRef.current;
    if (!root) return;
    // A width of 0 means the row is not laid out yet. Nothing is hidden on that evidence.
    if (root.clientWidth <= 0) return;
    const cs = getComputedStyle(root);
    const inner = root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const compact = inner <= COMPACT_WIDTH;
    const keyOf = (id: string) => `${id}:${compact ? 'c' : 'l'}`;
    for (const el of root.querySelectorAll<HTMLElement>('[data-group-slot]')) {
      widths.current.set(keyOf(el.dataset.groupSlot ?? ''), el.offsetWidth);
    }
    // The More button's width changes with the number of groups in it. The fit uses the widest it has been, so a fit does not
    // flip between two answers as the button grows and shrinks.
    const more = root.querySelector<HTMLElement>('[data-more-slot]');
    // Kept under its own key: the loop above also records the More slot's width, which varies with the groups in it.
    const moreKey = keyOf('more-widest');
    const moreWidth = Math.max(more ? more.offsetWidth : 0, widths.current.get(moreKey) ?? 0, MORE_WIDTH_GUESS);
    widths.current.set(moreKey, moreWidth);
    // The toggle's whole group, including its separator, is always shown, so it is measured in place.
    const toggleGroup = root.querySelector<HTMLElement>('[data-group-slot="symbols"]');
    const toggleWidth = toggleGroup ? toggleGroup.offsetWidth + ITEM_GAP : 0;
    const groupWidths = new Map(TOOL_GROUPS.map((g) => [g.id, (widths.current.get(keyOf(g.id)) ?? 0) + ITEM_GAP] as const));
    const hidden = [...hiddenByFit(TOOL_GROUPS.map((g) => g.id), groupWidths, LEAVE_FIRST, inner - toggleWidth, moreWidth + ITEM_GAP)];
    setHiddenIds((prev) => (prev.join() === hidden.join() ? prev : hidden));
  };
  useLayoutEffect(() => {
    fit();
  }, [mode, symbolsShown]);

  // The row is re-fitted when its own width changes, for example when the window or the panel resizes.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  const shown = TOOL_GROUPS.filter((g) => !hiddenIds.includes(g.id));
  const hidden = TOOL_GROUPS.filter((g) => hiddenIds.includes(g.id));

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
      {shown.map((group, i) => (
        <span key={group.id} className="sk-group" data-group-slot={group.id} data-group={group.id}>
          {i > 0 && shown[i - 1]!.section !== group.section ? <span className="sk-sep" aria-hidden="true" /> : null}
          <ToolGroupControl group={group} mode={mode} disabled={disabled} onPick={onPick} stop={stop} setStop={setStop} />
        </span>
      ))}
      {hidden.length > 0 ? (
        <MoreControl
          groups={hidden}
          mode={mode}
          disabled={disabled}
          onPick={onPick}
          stop={stop}
          setStop={setStop}
          needsSeparator={shown.length > 0 && shown[shown.length - 1]!.section !== hidden[0]!.section}
        />
      ) : null}
      {onToggleSymbols ? (
        <span className="sk-group sk-group-toggle" data-group-slot="symbols" data-group="symbols">
          <span className="sk-sep" aria-hidden="true" />
          <span className="tip-host tip-below">
            <button
              type="button"
              className="sk-tool sk-toggle"
              aria-pressed={symbolsShown}
              aria-describedby="sk-tip-symbols"
              disabled={disabled}
              data-testid="sketch-toggle-symbols"
              data-roving="true"
              data-roving-id="symbols"
              tabIndex={stop === 'symbols' ? 0 : -1}
              onFocus={() => setStop('symbols')}
              onClick={() => onToggleSymbols(!symbolsShown)}
            >
              <span className="sk-chip-glyph" aria-hidden="true">
                H
              </span>
              <span className="sk-tool-text">Symbols</span>
            </button>
            <span role="tooltip" id="sk-tip-symbols" className="tip">
              Show or hide constraint symbols
            </span>
          </span>
        </span>
      ) : null}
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

/** The name a method has on the toolbar's tooltip and label: "Rectangle: centre". */
function groupMethodName(group: ToolGroupInfo, method: ToolInfo): string {
  return `${group.label}: ${method.method ?? method.label.toLowerCase()}`;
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
  if (methods.length === 1 && !group.menu) {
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
  const fullName = groupMethodName(group, current);
  return (
    <span className="sk-split" data-testid={`sketch-group-${group.id}`} data-group={group.id}>
      <span className="tip-host tip-below">
        <button
          ref={mainRef}
          type="button"
          className="sk-tool sk-tool-main"
          aria-label={fullName}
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
          <span className="sk-tool-text">{group.showMethod ? current.short : group.label}</span>
        </button>
        <span role="tooltip" id={tipId} className="tip">
          {fullName}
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

interface MoreControlProps {
  readonly groups: readonly ToolGroupInfo[];
  readonly mode: SketchMode;
  readonly disabled: boolean;
  readonly onPick: (info: ToolInfo) => void;
  readonly stop: string;
  readonly setStop: (id: string) => void;
  readonly needsSeparator: boolean;
}

/**
 * The More button: the groups that do not fit the row, as one menu of their methods.
 * Choosing a method starts that group's tool, as the group's own button would.
 */
function MoreControl({ groups, mode, disabled, onPick, stop, setStop, needsSeparator }: MoreControlProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const methods = groups.flatMap((g) => methodsOf(g.id));
  const active = mode !== 'select' && groups.some((g) => toolInfo(mode).group === g.id);
  const current = mode === 'select' ? undefined : toolInfo(mode).kind;

  const choose = (m: ToolInfo) => {
    setOpen(false);
    onPick(m);
    buttonRef.current?.focus();
  };

  return (
    <span className="sk-group" data-group-slot="more" data-more-slot="true" data-testid="sketch-more">
      {needsSeparator ? <span className="sk-sep" aria-hidden="true" /> : null}
      <span className="tip-host tip-below">
        <button
          ref={buttonRef}
          type="button"
          className="sk-tool sk-more"
          aria-label="More sketch tools"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-pressed={active}
          disabled={disabled}
          data-testid="sketch-more-button"
          data-roving="true"
          data-roving-id="more"
          tabIndex={stop === 'more' ? 0 : -1}
          onFocus={() => setStop('more')}
          onClick={() => setOpen((o) => !o)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setOpen(true);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <span className="sk-more-dots" aria-hidden="true">
            ···
          </span>
          <span className="sk-tool-text">More</span>
        </button>
        <span role="tooltip" className="tip">
          More tools: {groups.map((g) => g.label).join(', ')}
        </span>
      </span>
      {open ? (
        <SketchMethodMenu
          groupId="more"
          groupLabel="More"
          methods={methods}
          current={current ?? null}
          anchor={buttonRef}
          focusOn="first"
          onChoose={choose}
          onClose={(returnFocus) => {
            setOpen(false);
            if (returnFocus) buttonRef.current?.focus();
          }}
        />
      ) : null}
    </span>
  );
}
