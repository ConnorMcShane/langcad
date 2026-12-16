// The full-width toolbar under the top bar. In part mode it holds the part tools in groups separated by thin lines.
// When the window is too narrow, the tools that do not fit move into a More menu, so nothing is cut off. In sketch mode
// the part tools are replaced by a slot that the sketch toolbar fills (element id SKETCH_SLOT_ID).
// Keyboard: one tab stop (roving focus). Left and Right move between the buttons, Home and End go to the ends, Down or
// Enter on More opens its menu, Up and Down move in the menu, and Escape closes it.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { modelling } from '../modelling/runtime';
import { sketchMode } from '../sketch-mode';
import { SketchToolbar } from '../sketch/ui/SketchToolbar';
import '../sketch/ui/sketch.css';
import { useWorkspace } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { partTools, type PartTool, type PartToolGroup, type PartToolState } from './part-tools';

/** The element the sketch toolbar renders into while a sketch is open. */
export const SKETCH_SLOT_ID = 'sketch-toolbar-slot';

const MORE_ID = 'more';
const MORE_WIDTH = 96;
const GROUP_GAP = 13;
const GROUP_ORDER: PartToolGroup[] = ['sketch', 'history', 'features', 'edges'];

export function CommandToolbar() {
  const mode = useWorkspace((s) => s.mode);
  const dialog = useWorkspace((s) => s.featureDialog);
  const canUndo = useStore(modelling.store, (s) => s.canUndo);
  const canRedo = useStore(modelling.store, (s) => s.canRedo);
  const busy = useStore(modelling.store, (s) => s.busy);
  const preview = useStore(modelling.store, (s) => s.preview);
  const state: PartToolState = { canUndo, canRedo, busy, locked: dialog !== null || preview !== null };

  if (mode.kind === 'sketch') return <SketchModeToolbar state={state} />;
  return <PartToolbar state={state} />;
}

/** Sketch mode: Undo and Redo (they step back through the sketch's own actions first), then the sketch tools in the slot. */
function SketchModeToolbar({ state }: { state: PartToolState }) {
  const s = useSyncExternalStore(sketchMode.subscribe, sketchMode.getState);
  return (
    <div className="command-toolbar" role="toolbar" aria-label="Sketch tools" data-testid="command-toolbar" data-mode="sketch">
      <div className="command-bar">
        <div className="command-group">
          <ToolButton label="Undo" shortcut="Ctrl+Z" text="Undo" onActivate={() => void sketchMode.undo()} disabled={!state.canUndo} testId="undo-button" className="has-text">
            <Icon name="undo" size={15} />
          </ToolButton>
          <ToolButton label="Redo" shortcut="Ctrl+Shift+Z" text="Redo" onActivate={() => void sketchMode.redo()} disabled={!state.canRedo} testId="redo-button" className="has-text">
            <Icon name="redo" size={15} />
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
  const tools = partTools();
  const barRef = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  // How many tools, in order, fit on the bar. The rest are in the More menu.
  const [fit, setFit] = useState(tools.length);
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
      const avail = bar.clientWidth;
      const total = tools.reduce((sum, t) => sum + (widths.current.get(t.id) ?? 0), 0) + (new Set(tools.map((t) => t.group)).size - 1) * GROUP_GAP;
      if (total <= avail) {
        setFit(tools.length);
        return;
      }
      let used = MORE_WIDTH;
      let n = 0;
      for (const t of tools) {
        const w = widths.current.get(t.id) ?? 0;
        if (used + w > avail) break;
        used += w;
        n++;
      }
      setFit(n);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    measure();
    return () => observer.disconnect();
    // The tool list is fixed for a build; only the width of the bar changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A tool that moved into the menu cannot hold the tab stop; the More button takes it.
  const shown = tools.slice(0, fit);
  const overflow = tools.slice(fit);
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
  const label = tools[0] ? groupName(tools[0].group) : '';
  return (
    <div className="command-group" role="group" aria-label={label}>
      {tools.map((t) => (
        <ToolItem key={t.id} tool={t} state={state} tabIndex={activeId === t.id ? 0 : -1} onFocus={() => onFocusTool(t.id)} />
      ))}
    </div>
  );
}

function groupName(group: PartToolGroup): string {
  return { history: 'History', sketch: 'Sketch', features: 'Features', edges: 'Edge features' }[group];
}

function ToolItem({ tool, state, tabIndex, onFocus }: { tool: PartTool; state: PartToolState; tabIndex: number; onFocus: () => void }) {
  return (
    <span className="command-item" data-tool-id={tool.id} onFocus={onFocus}>
      <ToolButton
        label={tool.label}
        shortcut={tool.shortcut}
        text={tool.text}
        disabled={tool.disabled(state)}
        onActivate={() => tool.run()}
        tipSide="below"
        testId={tool.testId}
        tabIndex={tabIndex}
      >
        <Icon name={tool.icon} size={15} />
      </ToolButton>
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
      {tools.map((t) => (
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
            <Icon name={t.icon} size={14} />
            <span>{t.label}</span>
            {t.shortcut ? <kbd>{t.shortcut}</kbd> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
