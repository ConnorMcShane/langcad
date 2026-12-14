import { useEffect, useRef, useState } from 'react';
import { MODEL_UNIT } from '@cad/config';
import { appCommands } from '../commands/app-commands';
import { commandById, type CommandId } from '../commands/commands';
import { useWorkspace, workspaceStore } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { ViewCube } from './ViewCube';
import type { Vec3 } from './camera-math';
import { SceneViewport } from './scene-viewport';
import { attachViewport, detachViewport } from './viewport-registry';

/** Developer hook for end-to-end tests. Exposed in development builds only. */
function installDebugHook(viewport: SceneViewport): () => void {
  const w = window as unknown as { __sketchStudio?: unknown };
  w.__sketchStudio = {
    viewport: () => viewport.snapshot(),
    project: (p: Vec3) => viewport.projectToCanvas(p),
    workspace: () => workspaceStore.getState(),
  };
  return () => {
    delete w.__sketchStudio;
  };
}

function formatLength(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '–';
  return Number(value.toPrecision(3)).toString();
}

export function ViewportPane() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<SceneViewport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gridSpacing, setGridSpacing] = useState(0);
  const projection = useWorkspace((s) => s.projection);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let vp: SceneViewport;
    try {
      vp = new SceneViewport(host, workspaceStore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The viewport failed to start.');
      return;
    }
    attachViewport(vp);
    const unsubscribeGrid = vp.onGridSpacing(setGridSpacing);
    setViewport(vp);
    const removeDebugHook = import.meta.env.DEV ? installDebugHook(vp) : () => undefined;
    return () => {
      removeDebugHook();
      unsubscribeGrid();
      detachViewport(vp);
      vp.dispose();
    };
  }, []);

  if (error) {
    return (
      <section className="viewport viewport-error" aria-label="3D viewport" role="alert">
        <div className="error-state">
          <Icon name="target" size={28} />
          <h2>3D viewport unavailable</h2>
          <p>{error}</p>
          <p className="muted">
            The workspace needs WebGL 2. Use a current Chrome, Edge, Firefox or Safari, and check that hardware
            acceleration is on.
          </p>
        </div>
      </section>
    );
  }

  const run = (id: CommandId) => () => commandById(appCommands, id).run();
  const orthographic = projection === 'orthographic';

  return (
    <section className="viewport" aria-label="3D viewport">
      <div ref={hostRef} className="viewport-host" />

      <div className="viewport-toolbar" role="toolbar" aria-label="View tools" aria-orientation="vertical">
        <ToolButton label="Fit view" shortcut="F" onActivate={run('view.fit')} tipSide="right" testId="fit-view">
          <Icon name="fit" />
        </ToolButton>
        <ToolButton
          label={orthographic ? 'Switch to perspective' : 'Switch to orthographic'}
          shortcut="P"
          pressed={orthographic}
          onActivate={run('view.projection')}
          tipSide="right"
          testId="projection-toggle"
        >
          <Icon name={orthographic ? 'ortho' : 'persp'} />
        </ToolButton>
      </div>

      <ViewCube viewport={viewport} />

      <div className="viewport-empty" aria-live="polite">
        <p className="viewport-empty-title">Empty part</p>
        <p className="muted">No bodies or sketches yet. Modelling tools arrive in later phases.</p>
      </div>

      <div className="viewport-status">
        <span>
          Z up · {MODEL_UNIT}
        </span>
        <span className="viewport-status-right">
          <span data-testid="projection-label">{orthographic ? 'Orthographic' : 'Perspective'}</span>
          <span aria-hidden="true">·</span>
          <span data-testid="grid-label">
            Grid {formatLength(gridSpacing)} {MODEL_UNIT}
          </span>
        </span>
      </div>
    </section>
  );
}
