import { useEffect, useRef } from 'react';
import { appCommands } from '../commands/app-commands';
import { type CommandGroup } from '../commands/commands';
import { workspaceStore } from '../state/workspace-store';
import { showGuide } from '../guide/guide-state';
import { Icon } from '../ui/Icon';

const GROUPS: CommandGroup[] = ['View', 'Panels', 'Selection', 'Edit', 'Appearance', 'Tools', 'Help'];

const MOUSE: [string, string][] = [
  ['Orbit', 'Left drag on empty space'],
  ['Pan', 'Middle or right drag, or Shift + left drag'],
  ['Zoom', 'Scroll wheel, towards the cursor'],
  ['Select', 'Click an item. Vertices and edges win over faces. Click empty space to clear.'],
  ['Multi-select', 'Shift + click adds or removes an item'],
  ['Cancel', 'Escape clears the selection'],
];

export function ShortcutsDialog() {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const close = () => workspaceStore.getState().setShortcutsOpen(false);

  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" className="dialog" data-testid="shortcuts-dialog">
        <header className="dialog-header">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button ref={closeRef} type="button" className="icon-only" aria-label="Close shortcuts" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <div className="dialog-body">
          {GROUPS.map((group) => {
            const rows = appCommands.filter((c) => c.group === group && c.shortcut);
            if (rows.length === 0) return null;
            return (
              <section key={group} className="shortcut-group">
                <h3>{group}</h3>
                <dl>
                  {rows.map((c) => (
                    <div className="shortcut-row" key={c.id}>
                      <dt>{c.label}</dt>
                      <dd>
                        <kbd>{c.shortcut}</kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
          <section className="shortcut-group">
            <h3>File</h3>
            <dl>
              <div className="shortcut-row">
                <dt>Save project</dt>
                <dd>
                  <kbd>Ctrl/⌘ S</kbd>
                </dd>
              </div>
              <div className="shortcut-row">
                <dt>Open project</dt>
                <dd>
                  <kbd>Ctrl/⌘ O</kbd>
                </dd>
              </div>
            </dl>
          </section>
          <section className="shortcut-group">
            <h3>Guide</h3>
            <p>
              <button
                type="button"
                className="btn"
                data-testid="shortcuts-guide"
                onClick={() => {
                  close();
                  showGuide();
                }}
              >
                Open the user guide
              </button>
            </p>
          </section>
          <section className="shortcut-group">
            <h3>Mouse</h3>
            <dl>
              {MOUSE.map(([k, v]) => (
                <div className="shortcut-row" key={k}>
                  <dt>{k}</dt>
                  <dd className="shortcut-text">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
