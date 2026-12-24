// The full-width toolbar under the top bar. In part mode it holds the part tools in groups separated by thin lines.
// When the window is too narrow, the tools that do not fit move into a More menu, so nothing is cut off. In sketch mode
// the part tools are replaced by a slot that the sketch toolbar fills (element id SKETCH_SLOT_ID).
// Keyboard: one tab stop (roving focus). Left and Right move between the buttons, Home and End go to the ends, Down or
// Enter on More opens its menu, Up and Down move in the menu, and Escape closes it.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { sketchMode } from '../sketch-mode';
import { SketchToolbar } from '../sketch/ui/SketchToolbar';
import '../sketch/ui/sketch.css';
import { useWorkspace } from '../state/workspace-store';
import { Icon, type IconName } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { partGroupName, partTools, type PartTool, type PartToolGroup, type PartToolMethod, type PartToolState } from './part-tools';
import { usePartToolState } from './part-tool-state';
import { shownTools } from './part-toolbar-layout';

/** The element the sketch toolbar renders into while a sketch is open. */
export const SKETCH_SLOT_ID = 'sketch-toolbar-slot';

const MORE_ID = 'more';
/** Large enough to tell the tools apart at a glance: the icon stands alone, and the name is in the tooltip. */
const TOOL_ICON = 20;
/** What goes into More first when the window is narrow. */
const RARE_TOOLS = ['surface', 'rib', 'draft', 'thicken', 'scale', 'thread', 'import'];
const GROUP_ORDER: PartToolGroup[] = ['sketch', 'history', 'features', 'assembly', 'modify', 'edges', 'inspect'];

/** A method that has an icon of its own shows it (Loft, Helix, Split); the others show their tool's icon. */
function methodIcon(id: string, fallback: IconName): IconName {
  return id === 'sweep' || id === 'loft' || id === 'helix' || id === 'split' ? id : fallback;
}

export function CommandToolbar() {
  const mode = useWorkspace((s) => s.mode);
  const state = usePartToolState();

  if (mode.kind === 'sketch') return <SketchModeToolbar />;
  return <PartToolbar state={state} />;
}

/** Sketch mode: Undo and Redo (they step back through the sketch's own actions first), then the sketch tools in the slot. */
function SketchModeToolbar() {
  const s = useSyncExternalStore(sketchMode.subscribe, sketchMode.getState);
  return (
    <div className="command-toolbar" role="toolbar" aria-label="Sketch tools" data-testid="command-toolbar" data-mode="sketch">
      <div className="command-bar">
        <div className="command-group">
          <ToolButton label="Undo" shortcut="Ctrl+Z" onActivate={() => void sketchMode.undo()} disabled={!s.canUndo} testId="undo-button">
            <Icon name="undo" size={TOOL_ICON} />
          </ToolButton>
          <ToolButton label="Redo" shortcut="Ctrl+Shift+Z" onActivate={() => void sketchMode.redo()} disabled={!s.canRedo} testId="redo-button">
            <Icon name="redo" size={TOOL_ICON} />
          </ToolButton>
        </div>
        <div className="toolbar-slot" id={SKETCH_SLOT_ID} data-testid="sketch-toolbar-slot">
          <SketchToolbar mode={(sketchMode.toolMode() as never) ?? 'select'} onPick={(info) => sketchMode.pickTool(info.kind)} disabled={s.finishing} />
        </div>
      </div>
    </div>
  );
}

function PartToolbar({ state }: { state: PartToolState }) {
  const tools = partTools().filter((t) => !t.offBar);
  const barRef = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  // The tools on the bar, by id. The rest are in the More menu.
  const [fit, setFit] = useState(() => tools.map((t) => t.id).join(' '));
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeId, setActiveId] = useState<string>(tools[0]?.id ?? MORE_ID);
  const moreRef = useRef<HTMLButtonElement>(null);
  const wasMenuOpen = useRef(false);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const measure = () => {
      // A tool's width is taken while it is shown, and kept for when it moves into the menu.
      for (const el of bar.querySelectorAll<HTMLElement>('[data-tool-id]')) {
        widths.current.set(el.dataset.toolId!, el.offsetWidth);
      }
      const groups = bar.querySelectorAll<HTMLElement>('.command-group');
      const style = groups[1] && getComputedStyle(groups[1]);
      const gap = style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) : undefined;
      setFit(shownTools(tools, widths.current, bar.clientWidth, RARE_TOOLS, gap).map((t) => t.id).join(' '));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    measure();
    return () => observer.disconnect();
    // The tool list is fixed for a build; only the width of the bar changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A tool that moved into the menu cannot hold the tab stop; the More button takes it.
  const onBar = new Set(fit.split(' '));
  const shown = tools.filter((t) => onBar.has(t.id));
  const overflow = tools.filter((t) => !onBar.has(t.id));
  const effectiveActive = shown.some((t) => t.id === activeId) || (activeId === MORE_ID && overflow.length > 0) ? activeId : shown[0]?.id ?? MORE_ID;

  useEffect(() => {
    if (wasMenuOpen.current && !menuOpen) moreRef.current?.focus();
    wasMenuOpen.current = menuOpen;
  }, [menuOpen]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(barRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []);
    if (items.length === 0) return;
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = i < 0 ? 0 : (i + 1) % items.length;
    else if (e.key === 'ArrowLeft') next = i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next === null) return;
    e.preventDefault();
    items[next]!.focus();
    setActiveId(items[next]!.dataset.toolId ?? MORE_ID);
  };

  return (
    <div className="command-toolbar" role="toolbar" aria-label="Part tools" data-testid="command-toolbar" data-mode="part" onKeyDown={onKeyDown}>
      <div className="command-bar" ref={barRef}>
        {GROUP_ORDER.map((group) => {
          const inGroup = shown.filter((t) => t.group === group);
          if (inGroup.length === 0) return null;
          return <ToolGroup key={group} tools={inGroup} state={state} activeId={effectiveActive} onFocusTool={setActiveId} />;
        })}
        {overflow.length > 0 ? (
          <div className="command-more" data-tool-id={MORE_ID}>
            <button
              ref={moreRef}
              type="button"
              className="tool-button has-text command-more-button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="More tools"
              tabIndex={effectiveActive === MORE_ID ? 0 : -1}
              data-testid="toolbar-more"
              data-tool-id={MORE_ID}
              onFocus={() => setActiveId(MORE_ID)}
              onClick={() => setMenuOpen((o) => !o)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMenuOpen(true);
                }
              }}
            >
              <Icon name="more" size={15} />
              <span className="tool-text">More</span>
            </button>
            {menuOpen ? <MoreMenu tools={overflow} state={state} onClose={() => setMenuOpen(false)} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ToolGroup({
  tools,
  state,
  activeId,
  onFocusTool,
}: {
  tools: readonly PartTool[];
  state: PartToolState;
  activeId: string | null;
  onFocusTool: (id: string) => void;
}) {
  const label = tools[0] ? partGroupName(tools[0].group) : '';
  return (
    <div className="command-group" role="group" aria-label={label}>
      {tools.map((t) => (
        <ToolItem key={t.id} tool={t} state={state} tabIndex={activeId === t.id ? 0 : -1} onFocus={() => onFocusTool(t.id)} />
      ))}
    </div>
  );
}

function ToolItem({ tool, state, tabIndex, onFocus }: { tool: PartTool; state: PartToolState; tabIndex: number; onFocus: () => void }) {
  if (tool.methods) return <SplitItem tool={tool} methods={tool.methods} state={state} tabIndex={tabIndex} onFocus={onFocus} />;
  return (
    <span className="command-item" data-tool-id={tool.id} onFocus={onFocus}>
      <ToolButton
        label={tool.label}
        shortcut={tool.shortcut}
        help={tool.help}
        text={tool.text}
        disabled={tool.disabled(state)}
        pressed={tool.pressed?.(state)}
        onActivate={() => tool.run()}
        tipSide="below"
        testId={tool.testId}
        tabIndex={tabIndex}
      >
        <Icon name={tool.icon} size={TOOL_ICON} />
      </ToolButton>
    </span>
  );
}

/**
 * A split tool: its button runs the first method; the arrow opens a menu of the methods (Linear, Circular). The arrow opens
 * with Enter, Space or Down; Escape closes the menu and returns focus to the arrow; Down and Up move between the methods.
 */
function SplitItem({ tool, methods, state, tabIndex, onFocus }: { tool: PartTool; methods: readonly PartToolMethod[]; state: PartToolState; tabIndex: number; onFocus: () => void }) {
  const [open, setOpen] = useState(false);
  const arrowRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const disabled = tool.disabled(state);
  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    arrowRef.current?.focus();
  };
  const onMenuKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };
  return (
    <span className="command-item command-split" data-tool-id={tool.id} onFocus={onFocus}>
      <ToolButton label={tool.label} help={tool.help} text={tool.text} disabled={disabled} onActivate={() => methods[0]!.run()} tipSide="below" testId={tool.testId} tabIndex={tabIndex}>
        <Icon name={tool.icon} size={TOOL_ICON} />
      </ToolButton>
      <button
        ref={arrowRef}
        type="button"
        className="command-split-arrow"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${tool.label} methods`}
        title={`${tool.label}: ${methods.map((m) => m.label).join(', ')}`}
        disabled={disabled}
        tabIndex={-1}
        data-testid={`${tool.testId}-menu`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Icon name="chevron-down" size={10} />
      </button>
      {open ? (
        <ul className="command-menu command-split-menu" role="menu" aria-label={`${tool.label} methods`} ref={listRef} onKeyDown={onMenuKeyDown}>
          {methods.map((m) => (
            <li key={m.id} role="none">
              <button
                type="button"
                role="menuitem"
                aria-label={m.label}
                title={m.help}
                data-testid={m.testId}
                onClick={() => {
                  setOpen(false);
                  m.run();
                }}
              >
                <Icon name={methodIcon(m.id, tool.icon)} size={18} />
                <span className="menu-text">
                  <span>{m.label}</span>
                  <span className="menu-help" aria-hidden="true">{m.help}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </span>
  );
}

function MoreMenu({ tools, state, onClose }: { tools: readonly PartTool[]; state: PartToolState; onClose: () => void }) {
  const listRef = useRef<HTMLUListElement>(null);
  // The first enabled item takes focus when the menu opens.
  useEffect(() => {
    listRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === 'Tab') {
      onClose();
    }
  };
  return (
    <ul className="command-menu" role="menu" aria-label="More tools" ref={listRef} onKeyDown={onKeyDown}>
      {tools.flatMap((t) =>
        t.methods
          ? // A split tool lists each of its methods, so each one is one menu item.
            t.methods.map((m) => (
              <li key={m.testId} role="none">
                <button type="button" role="menuitem" disabled={t.disabled(state)} data-testid={`more-${m.id}`} title={m.help} onClick={() => { onClose(); m.run(); }}>
                  <Icon name={methodIcon(m.id, t.icon)} size={16} />
                  <span>{m.label}</span>
                </button>
              </li>
            ))
          : [
              <li key={t.id} role="none">
                <button
                  type="button"
                  role="menuitem"
                  disabled={t.disabled(state)}
                  data-testid={`more-${t.id}`}
                  title={t.help}
                  onClick={() => {
                    onClose();
                    t.run();
                  }}
                >
                  <Icon name={t.icon} size={16} />
                  <span>{t.label}</span>
                  {t.shortcut ? <kbd>{t.shortcut}</kbd> : null}
                </button>
              </li>,
            ],
      )}
    </ul>
  );
}
