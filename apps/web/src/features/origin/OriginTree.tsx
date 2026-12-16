import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ORIGIN_ID, REFERENCE_PLANES, type ReferenceId } from '../../model/reference-geometry';
import type { SelectionItem } from '../../model/selection';
import { offerListPick } from '../dialogs/dialog-session';
import { useWorkspace, workspaceStore, type OriginPlanesMode } from '../../state/workspace-store';
import { ContextMenu } from '../../ui/ContextMenu';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';
import { planeFillColor, VIEWPORT_PALETTES } from '../../viewport/viewport-palette';

/** The choices for the default planes: how their fill behaves. Offered from the Origin row's options menu. */
export const ORIGIN_MODES: { value: OriginPlanesMode; label: string }[] = [
  { value: 'auto', label: 'Fade when solid' },
  { value: 'show', label: 'Always show' },
  { value: 'hide', label: 'Hide' },
];

/** The name a reference id has in the tree: Origin, or the plane's label. */
function refName(id: ReferenceId): string {
  if (id === ORIGIN_ID) return 'Origin';
  return REFERENCE_PLANES.find((p) => p.id === id)?.label ?? 'Plane';
}

/** The selection item for a reference id, as the store holds it. */
function refItem(id: ReferenceId): SelectionItem {
  return { kind: 'reference', id };
}

/** The reference id of a selection item, or null when it is topology. */
function refId(item: SelectionItem | null): ReferenceId | null {
  return item?.kind === 'reference' ? item.id : null;
}

const ORIGIN_TREE_KEY = ORIGIN_ID;

/**
 * Origin folder of the feature tree: the origin point and the three origin
 * planes. Implements the WAI-ARIA tree pattern with roving focus. Up and Down
 * move, Right and Left expand and collapse, Enter and Space select.
 */
export function OriginTree() {
  const expanded = useWorkspace((s) => s.treeExpanded[ORIGIN_TREE_KEY] ?? true);
  const selection = useWorkspace((s) => s.selection);
  const hover = useWorkspace((s) => refId(s.hover));
  const theme = useWorkspace((s) => s.theme);
  const selectedIds = new Set(selection.map((i) => refId(i)).filter((id): id is ReferenceId => id !== null));
  const [focusId, setFocusId] = useState<ReferenceId>(ORIGIN_ID);
  const rowRefs = useRef(new Map<ReferenceId, HTMLDivElement>());

  const visibleIds: ReferenceId[] = expanded
    ? [ORIGIN_ID, ...REFERENCE_PLANES.map((p) => p.id)]
    : [ORIGIN_ID];

  const focusRow = useCallback((id: ReferenceId) => {
    setFocusId(id);
    rowRefs.current.get(id)?.focus();
  }, []);

  const select = (id: ReferenceId) => {
    // While a dialog is open, a plane or the origin offers itself to the dialog instead of selecting in the viewport.
    if (offerListPick({ kind: 'plane', id, name: refName(id) }) !== null) {
      setFocusId(id);
      return;
    }
    workspaceStore.getState().select(refItem(id));
    setFocusId(id);
  };

  const setExpanded = (value: boolean) => {
    workspaceStore.getState().setTreeExpanded(ORIGIN_TREE_KEY, value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, id: ReferenceId) => {
    const index = visibleIds.indexOf(id);
    switch (event.key) {
      case 'ArrowDown': {
        const next = visibleIds[Math.min(visibleIds.length - 1, index + 1)];
        if (next) focusRow(next);
        break;
      }
      case 'ArrowUp': {
        const prev = visibleIds[Math.max(0, index - 1)];
        if (prev) focusRow(prev);
        break;
      }
      case 'ArrowRight':
        if (id === ORIGIN_ID) {
          if (!expanded) setExpanded(true);
          else focusRow(REFERENCE_PLANES[0]!.id);
        }
        break;
      case 'ArrowLeft':
        if (id === ORIGIN_ID) {
          if (expanded) setExpanded(false);
        } else {
          focusRow(ORIGIN_ID);
        }
        break;
      case 'Enter':
      case ' ':
        select(id);
        break;
      case 'Home':
        focusRow(visibleIds[0]!);
        break;
      case 'End':
        focusRow(visibleIds[visibleIds.length - 1]!);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const rowProps = (id: ReferenceId) => ({
    selected: selectedIds.has(id),
    hovered: hover === id,
    focusable: focusId === id ? 0 : -1,
    onFocus: () => setFocusId(id),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => onKeyDown(e, id),
    onClick: () => {
      select(id);
      rowRefs.current.get(id)?.focus();
    },
    onMouseEnter: () => workspaceStore.getState().setHover(refItem(id)),
    onMouseLeave: () => {
      if (refId(workspaceStore.getState().hover) === id) workspaceStore.getState().setHover(null);
    },
    ref: (el: HTMLDivElement | null) => {
      if (el) rowRefs.current.set(id, el);
      else rowRefs.current.delete(id);
    },
  });

  const origin = rowProps(ORIGIN_ID);
  const originPlanes = useWorkspace((s) => s.originPlanes);
  const modeLabel = ORIGIN_MODES.find((m) => m.value === originPlanes)?.label ?? 'Fade when solid';
  // The options menu opens from the row's button, from a right click, or from the keyboard (Shift+F10 or the Menu key).
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const originRow = useRef<HTMLDivElement | null>(null);
  const openAt = (x: number, y: number) => setMenu({ x, y });
  const openFromRow = () => {
    const r = originRow.current?.getBoundingClientRect();
    if (r) openAt(r.left + 24, r.bottom);
  };

  return (
    <div role="tree" aria-label="Origin" className="tree">
      <div
        role="treeitem"
        aria-level={1}
        aria-expanded={expanded}
        aria-selected={origin.selected}
        tabIndex={origin.focusable}
        className={rowClass(origin.selected, origin.hovered)}
        data-testid="tree-origin"
        data-reference-id={ORIGIN_ID}
        ref={(el) => {
          originRow.current = el;
          origin.ref(el);
        }}
        onFocus={origin.onFocus}
        onKeyDown={(e) => {
          if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault();
            openFromRow();
            return;
          }
          origin.onKeyDown(e);
        }}
        onClick={origin.onClick}
        onContextMenu={(e: MouseEvent) => {
          e.preventDefault();
          openAt(e.clientX, e.clientY);
        }}
        onMouseEnter={origin.onMouseEnter}
        onMouseLeave={origin.onMouseLeave}
      >
        <button
          type="button"
          className="tree-chevron"
          tabIndex={-1}
          aria-label={expanded ? 'Collapse origin' : 'Expand origin'}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(!expanded);
          }}
        >
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} />
        </button>
        <Icon name="origin" size={14} className="tree-icon" />
        <span className="tree-label" title={`Default planes: ${modeLabel}`}>
          Origin
        </span>
        <span className="tree-row-action" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <ToolButton
            label={`Origin options. Default planes: ${modeLabel}`}
            onActivate={openFromRow}
            className="row-action origin-options"
            testId="origin-options"
          >
            <Icon name="more" size={13} />
          </ToolButton>
        </span>
      </div>
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="Origin options"
          onClose={() => setMenu(null)}
          items={ORIGIN_MODES.map((m) => ({
            label: m.value === originPlanes ? `${m.label} (current)` : m.label,
            onSelect: () => workspaceStore.getState().setOriginPlanes(m.value),
            testId: `origin-planes-${m.value}`,
          }))}
        />
      ) : null}

      {expanded
        ? REFERENCE_PLANES.map((plane) => {
            const p = rowProps(plane.id);
            return (
              <div
                key={plane.id}
                role="treeitem"
                aria-level={2}
                aria-selected={p.selected}
                tabIndex={p.focusable}
                className={`${rowClass(p.selected, p.hovered)} tree-child`}
                data-testid={`tree-${plane.id}`}
                data-reference-id={plane.id}
                ref={p.ref}
                onFocus={p.onFocus}
                onKeyDown={p.onKeyDown}
                onClick={p.onClick}
                onMouseEnter={p.onMouseEnter}
                onMouseLeave={p.onMouseLeave}
              >
                <Icon
                  name="plane"
                  size={14}
                  className="tree-icon"
                  style={{ color: swatch(planeFillColor(VIEWPORT_PALETTES[theme], plane.id)) }}
                />
                <span className="tree-label" title={`${plane.label}: ${plane.plane} plane`}>
                  {plane.label}
                </span>
              </div>
            );
          })
        : null}
    </div>
  );
}

function rowClass(selected: boolean, hovered: boolean): string {
  return ['tree-row', selected ? 'is-selected' : '', hovered && !selected ? 'is-hover' : '']
    .filter(Boolean)
    .join(' ');
}

function swatch(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
