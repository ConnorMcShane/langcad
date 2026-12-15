import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { ORIGIN_ID, REFERENCE_PLANES, type ReferenceId } from '../../model/reference-geometry';
import type { SelectionItem } from '../../model/selection';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { planeFillColor, VIEWPORT_PALETTES } from '../../viewport/viewport-palette';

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
        ref={origin.ref}
        onFocus={origin.onFocus}
        onKeyDown={origin.onKeyDown}
        onClick={origin.onClick}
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
        <span className="tree-label">Origin</span>
      </div>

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
                <span className="tree-label">{plane.label}</span>
                <span className="tree-detail">{plane.plane} plane</span>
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
