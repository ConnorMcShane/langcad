// The full-width toolbar under the top bar. In part mode it holds the part tools in groups separated by thin lines.
// The bar holds the tools that are used most, or the ones the user chose; all others are under More, by what they do. When the window
// is too narrow, the tools that do not fit go there too, so nothing is cut off. In sketch mode
// the part tools are replaced by a slot that the sketch toolbar fills (element id SKETCH_SLOT_ID).
// Keyboard: one tab stop (roving focus). Left and Right move between the buttons, Home and End go to the ends, Down or
// Enter on More opens its menu, Up and Down move in the menu, and Escape closes it.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { sketchMode } from '../sketch-mode';
import { SketchToolbar } from '../sketch/ui/SketchToolbar';
import '../sketch/ui/sketch.css';
import { useWorkspace, workspaceStore } from '../state/workspace-store';
import { ContextMenu } from '../ui/ContextMenu';
import { Icon, type IconName } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { partGroupName, partTools, USUAL_TOOLS, type PartTool, type PartToolGroup, type PartToolMethod, type PartToolState } from './part-tools';
import { usePartToolState } from './part-tool-state';
import { shownTools } from './part-toolbar-layout';

/** The element the sketch toolbar renders into while a sketch is open. */
export const SKETCH_SLOT_ID = 'sketch-toolbar-slot';

const MORE_ID = 'more';
/** Large enough to tell the tools apart at a glance: the icon stands alone, and the name is in the tooltip. */
const TOOL_ICON = 20;
/** What goes into More first when the window is narrow. */
const RARE_TOOLS = ['surface', 'rib', 'draft', 'thicken', 'scale', 'thread', 'import', 'rotate', 'gears', 'mirror', 'sweep', 'drawing', 'boolean', 'move', 'print-check', 'pattern'];
const GROUP_ORDER: PartToolGroup[] = ['sketch', 'history', 'features', 'assembly', 'modify', 'edges', 'inspect', 'make'];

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
  const all = partTools();
  const chosen = useWorkspace((s) => s.barTools);
  const wanted = chosen ?? USUAL_TOOLS;
  const tools = all.filter((t) => wanted.includes(t.id));
  const [barMenu, setBarMenu] = useState<{ x: number; y: number; tool: PartTool } | null>(null);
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
      setFit(shownTools(tools, widths.current, bar.clientWidth, RARE_TOOLS, gap, true).map((t) => t.id).join(' '));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    measure();
    return () => observer.disconnect();
    // The tools change only when the user puts one on the bar or takes one off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  // A tool that moved into the menu cannot hold the tab stop; the More button takes it.
  const onBar = new Set(fit.split(' '));
  const shown = tools.filter((t) => onBar.has(t.id));
  const overflow = all.filter((t) => !shown.includes(t));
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
          return <ToolGroup key={group} tools={inGroup} state={state} activeId={effectiveActive} onFocusTool={setActiveId} onMenu={(tool, x, y) => setBarMenu({ tool, x, y })} />;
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
            {menuOpen ? <MoreMenu tools={overflow} state={state} wanted={wanted} onClose={() => setMenuOpen(false)} /> : null}
          </div>
        ) : null}
      </div>
      {barMenu ? (
        <ContextMenu
          x={barMenu.x}
          y={barMenu.y}
          label={`${barMenu.tool.text} on the bar`}
          onClose={() => setBarMenu(null)}
          items={[
            { label: `Take ${barMenu.tool.text} off the bar`, testId: 'take-off-bar', onSelect: () => putOnBar(wanted, barMenu.tool.id, false) },
            { label: 'Back to the usual tools', testId: 'usual-tools', disabled: chosen === null, onSelect: () => workspaceStore.getState().setBarTools(null) },
          ]}
        />
      ) : null}
    </div>
  );
}

function putOnBar(wanted: readonly string[], id: string, on: boolean): void {
  const next = on ? [...wanted, id] : wanted.filter((x) => x !== id);
  // The usual set again is no choice: the bar then follows a later version of the app.
  const usual = next.length === USUAL_TOOLS.length && USUAL_TOOLS.every((x) => next.includes(x));
  workspaceStore.getState().setBarTools(usual ? null : next);
}

function ToolGroup({
  tools,
  state,
  activeId,
  onFocusTool,
  onMenu,
}: {
  tools: readonly PartTool[];
  state: PartToolState;
  activeId: string | null;
  onFocusTool: (id: string) => void;
  onMenu: (tool: PartTool, x: number, y: number) => void;
}) {
  const label = tools[0] ? partGroupName(tools[0].group) : '';
  return (
    <div className="command-group" role="group" aria-label={label}>
      {tools.map((t) => (
        <span
          key={t.id}
          className="command-place"
          onContextMenu={(e) => {
            e.preventDefault();
            onMenu(t, e.clientX, e.clientY);
          }}
        >
          <ToolItem tool={t} state={state} tabIndex={activeId === t.id ? 0 : -1} onFocus={() => onFocusTool(t.id)} />
        </span>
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

interface MoreRow {
  readonly testId: string;
  readonly icon: IconName;
  readonly label: string;
  readonly help: string;
  readonly shortcut?: string;
  readonly tool: PartTool;
  /** The row that puts its tool on the bar. The methods of one tool go there together. */
  readonly pin: boolean;
  readonly run: () => void;
}

/** The tools under More by what they do. A tool with methods is a section of its own, so that Join and Subtract say what they are for. */
function moreSections(tools: readonly PartTool[]): { readonly name: string; readonly rows: readonly MoreRow[] }[] {
  const row = (tool: PartTool): MoreRow => ({ testId: tool.testId, icon: tool.icon, label: tool.text, help: tool.help, tool, pin: true, run: tool.run, ...(tool.shortcut ? { shortcut: tool.shortcut } : {}) });
  const groups = GROUP_ORDER.flatMap((g) => {
    const rows = tools.filter((t) => t.group === g && !t.methods).map(row);
    return rows.length > 0 ? [{ name: partGroupName(g), rows }] : [];
  });
  const split = tools.flatMap((t) => (t.methods ? [{ name: t.text, rows: t.methods.map((m, i): MoreRow => ({ testId: i === 0 ? t.testId : m.testId, icon: methodIcon(m.id, t.icon), label: m.label, help: m.help, tool: t, pin: i === 0, run: m.run })) }] : []));
  return [...split, ...groups];
}

function MoreMenu({ tools, state, wanted, onClose }: { tools: readonly PartTool[]; state: PartToolState; wanted: readonly string[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // It opens under the button, and is moved to the left as far as the window needs.
    const over = el.getBoundingClientRect().right + 8 - window.innerWidth;
    if (over > 0) el.style.left = `${-over}px`;
    // The first enabled item takes focus when the menu opens.
    el.querySelector<HTMLButtonElement>('button[data-row]:not([disabled])')?.focus();
    const onDown = (e: PointerEvent) => {
      if (!el.parentElement?.contains(e.target as Node)) closeRef.current();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);
  // A tool that was put on the bar leaves this list, and the focus with it: the keys must go on working.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLButtonElement>('button[data-row]:not([disabled])')?.focus();
  }, [wanted]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = document.activeElement as HTMLButtonElement;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-row]:not([disabled])'));
      const i = items.findIndex((x) => x === at || x.parentElement === at.parentElement);
      items[e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      // From a tool to the button that keeps it on the bar, and back. The bar itself does not move.
      e.preventDefault();
      e.stopPropagation();
      at.parentElement?.querySelector<HTMLButtonElement>(e.key === 'ArrowRight' ? '.command-pin' : 'button[data-row]')?.focus();
    } else if (e.key === 'Tab') {
      onClose();
    }
  };
  return (
    <div className="command-menu command-all" role="menu" aria-label="More tools" ref={ref} onKeyDown={onKeyDown} data-testid="more-tools">
      {moreSections(tools).map((s) => (
        <div key={s.name} role="group" aria-label={s.name} className="command-section">
          <div className="command-section-name" aria-hidden="true">{s.name}</div>
          {s.rows.map((r) => (
            <div key={r.testId} role="none" className="command-row">
              <button
                type="button"
                role="menuitem"
                data-row
                tabIndex={-1}
                disabled={r.tool.disabled(state)}
                data-testid={r.testId}
                title={r.help}
                onClick={() => {
                  onClose();
                  r.run();
                }}
              >
                <Icon name={r.icon} size={18} />
                <span>{r.label}</span>
                {r.shortcut ? <kbd>{r.shortcut}</kbd> : null}
              </button>
              {r.pin && !wanted.includes(r.tool.id) ? (
                <button type="button" role="menuitem" tabIndex={-1} className="command-pin" aria-label={`Keep ${r.tool.text} on the bar`} title={`Keep ${r.tool.text} on the bar`} data-testid={`pin-${r.tool.id}`} onClick={() => putOnBar(wanted, r.tool.id, true)}>
                  <Icon name="pin" size={14} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
