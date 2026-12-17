// Tool search (Onshape's "search tools"): a box that lists the tools of the current mode, filtered as the user types.
// Arrow keys choose, Enter starts the chosen tool, Escape closes and gives the focus back. A tool that cannot be used now
// is listed with its reason and does not start. The list is the toolbar's own (see search-model.ts).
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { sketchMode } from '../../sketch-mode';
import { SketchToolIcon } from '../../sketch/ui/SketchIcons';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { partTools } from '../part-tools';
import { usePartToolState } from '../part-tool-state';
import { partEntries, searchTools, sketchEntries, type SearchEntry } from './search-model';
import './tool-search.css';

/** The button in the toolbar that opens the search, and the element it is placed beside. */
export const TOOL_SEARCH_BUTTON = 'tool-search-button';

export function ToolSearch() {
  const mode = useWorkspace((s) => s.mode);
  const partState = usePartToolState();
  const sketch = useSyncExternalStore(sketchMode.subscribe, sketchMode.getState);
  const entries = useMemo<SearchEntry[]>(
    () => (mode.kind === 'sketch' ? sketchEntries(sketch, (kind) => sketchMode.pickTool(kind)) : partEntries(partTools(), partState)),
    [mode.kind, partState, sketch],
  );

  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const results = useMemo(() => searchTools(entries, query), [entries, query]);
  const current = results[Math.min(active, Math.max(0, results.length - 1))];

  const opener = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const restore = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const [place] = useState(() => {
    const btn = document.querySelector<HTMLElement>(`[data-testid="${TOOL_SEARCH_BUTTON}"]`);
    const r = btn?.getBoundingClientRect();
    return r ? { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) } : { top: 64, right: 12 };
  });

  const close = (giveFocusBack: boolean) => {
    if (giveFocusBack) restore.current = true;
    workspaceStore.getState().setToolSearchOpen(false);
  };
  useEffect(
    () => () => {
      if (restore.current && opener.current?.isConnected) opener.current.focus();
    },
    [],
  );

  // A press outside the box closes it, and the focus is left where the press put it.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && panel.current && !panel.current.contains(target)) {
        if (target instanceof HTMLElement && target.closest(`[data-testid="${TOOL_SEARCH_BUTTON}"]`)) return;
        close(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const choose = (entry: SearchEntry | undefined) => {
    if (!entry) return;
    if (entry.reason) {
      setNotice(`${entry.label} cannot be used now. ${entry.reason}`);
      return;
    }
    close(false);
    entry.run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (results.length === 0 ? 0 : (i + 1) % results.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (results.length === 0 ? 0 : (i - 1 + results.length) % results.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(current);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const summary =
    results.length === 0 ? `No tool matches "${query.trim()}".` : `${results.length} ${results.length === 1 ? 'tool' : 'tools'}. Arrow keys choose, Enter starts the tool.`;

  return (
    <div
      ref={panel}
      className="tool-search"
      role="dialog"
      aria-label={mode.kind === 'sketch' ? 'Search sketch tools' : 'Search tools'}
      data-testid="tool-search"
      data-mode={mode.kind === 'sketch' ? 'sketch' : 'part'}
      style={{ top: place.top, right: place.right }}
    >
      <div className="tool-search-field">
        <Icon name="search" size={15} />
        <input
          autoFocus
          type="text"
          role="combobox"
          aria-label={mode.kind === 'sketch' ? 'Search sketch tools' : 'Search tools'}
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="tool-search-list"
          aria-activedescendant={current ? optionId(results.indexOf(current)) : undefined}
          placeholder="Search tools, e.g. cut or round"
          autoComplete="off"
          spellCheck={false}
          value={query}
          data-testid="tool-search-input"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setNotice(null);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul id="tool-search-list" role="listbox" aria-label="Tools" className="tool-search-list" data-testid="tool-search-list">
        {results.map((entry, i) => {
          const unavailable = entry.reason !== null;
          return (
            <li
              key={entry.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              aria-disabled={unavailable || undefined}
              aria-describedby={unavailable ? `${optionId(i)}-why` : undefined}
              data-testid={`tool-search-option-${entry.id}`}
              data-unavailable={unavailable ? 'true' : undefined}
              className={`tool-search-option${i === active ? ' is-active' : ''}${unavailable ? ' is-unavailable' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(entry)}
            >
              <span className="tool-search-icon" aria-hidden="true">
                {entry.icon.kind === 'part' ? <Icon name={entry.icon.name} size={15} /> : <SketchToolIcon kind={entry.icon.tool} />}
              </span>
              <span className="tool-search-name">{entry.label}</span>
              {entry.context ? <span className="tool-search-context">{entry.context}</span> : null}
              {entry.shortcut ? <kbd className="tool-search-key">{entry.shortcut}</kbd> : null}
              {unavailable ? (
                <span className="tool-search-why" id={`${optionId(i)}-why`}>
                  Cannot be used now: {entry.reason}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="tool-search-status" role="status" aria-live="polite" data-testid="tool-search-status">
        {notice ?? summary}
      </p>
    </div>
  );
}

function optionId(i: number): string {
  return `tool-search-option-${i}`;
}
