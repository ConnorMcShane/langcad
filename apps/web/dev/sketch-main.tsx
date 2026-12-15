/**
 * Development-only sketch page at /dev/sketch.html. It runs the real viewport
 * with the sketch layer, and an in-memory SketchHost (no document, no solver).
 * It is excluded from the production build: vite builds only index.html.
 */
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SceneViewport } from '../src/viewport/scene-viewport';
import { bodyCatalog } from '../src/viewport/body-catalog';
import { useWorkspace, workspaceStore } from '../src/state/workspace-store';
import { MemorySketchHost } from '../src/sketch/host/memory-host';
import { frameFromReferencePlane } from '../src/sketch/plane/frame';
import { SketchController } from '../src/sketch/interaction/sketch-controller';
import type { SessionView } from '../src/sketch/interaction/session';
import { toolForKey, type ToolInfo } from '../src/sketch/tools/catalog';
import { SketchToolbar } from '../src/sketch/ui/SketchToolbar';
import { SketchStatus } from '../src/sketch/ui/SketchStatus';
import { UNSOLVED, type Mobility, type SketchStates } from '../src/sketch/host/sketch-host';
import type { ReferenceId } from '../src/model/reference-geometry';

type PlaneId = Exclude<ReferenceId, 'origin'>;
import { SAMPLE_CONSTRAINTS, SAMPLE_ENTITIES } from './sketch/sample';
import '../src/styles/tokens.css';
import '../src/styles/layout.css';
import '../src/styles/components.css';
import '../src/styles/viewport.css';
import '../src/sketch/ui/sketch.css';
import './sketch/sketch-dev.css';

const PLANES: { id: PlaneId; label: string }[] = [
  { id: 'plane-xy', label: 'Top' },
  { id: 'plane-xz', label: 'Front' },
  { id: 'plane-yz', label: 'Right' },
];

/** Solver-state colours for the dev page only. These are fixtures, not a solve: they show the palette on real geometry. */
function fixtureStates(host: MemorySketchHost): SketchStates {
  const snap = host.snapshot();
  const lines = snap.entities.filter((e) => e.kind === 'line').map((e) => e.id);
  const circles = snap.entities.filter((e) => e.kind === 'circle').map((e) => e.id);
  const mobility: Record<string, Mobility> = {};
  for (const id of lines.slice(0, 2)) mobility[id] = 'free';
  for (const id of lines.slice(2)) mobility[id] = 'fixed';
  for (const id of circles) mobility[id] = 'conflict';
  return {
    ...UNSOLVED,
    status: 'under',
    dof: 4,
    mobility,
    diagnostics: [{ severity: 'warning', message: 'Fixture colours: no solver is connected.', constraintIds: [], entityIds: [] }],
  };
}

declare global {
  interface Window {
    __sketchDev?: unknown;
  }
}

function SketchDevPage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<SceneViewport | null>(null);
  const controllerRef = useRef<SketchController | null>(null);
  const memoryHostRef = useRef<MemorySketchHost | null>(null);
  const [view, setView] = useState<SessionView | null>(null);
  const [plane, setPlane] = useState<PlaneId>('plane-xy');
  const [message, setMessage] = useState<string | null>(null);
  const [symbolsShown, setSymbolsShown] = useState(true);
  const theme = useWorkspace((s) => s.theme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    controllerRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    const viewport = new SceneViewport(container, workspaceStore, bodyCatalog);
    viewportRef.current = viewport;
    const canvas = container.querySelector('canvas');
    if (!canvas) throw new Error('The viewport did not create a canvas.');
    const controller = new SketchController({
      viewport,
      host: container,
      canvas,
      theme: workspaceStore.getState().theme,
      onChange: (kind) => {
        if (kind === 'exit') controller.close();
        setView(controller.view());
      },
    });
    controllerRef.current = controller;
    const host = new MemorySketchHost(frameFromReferencePlane('plane-xy'), { entities: SAMPLE_ENTITIES, constraints: SAMPLE_CONSTRAINTS });
    memoryHostRef.current = host;
    controller.open(host);
    setView(controller.view());
    window.__sketchDev = {
      view: () => controller.view(),
      isOpen: () => controller.isOpen,
      snapshot: () => memoryHostRef.current?.snapshot() ?? null,
      // A change made from outside the sketch (no focus change), to test that open edits survive it.
      select: (ids: string[]) => memoryHostRef.current?.setSelection(ids),
      planeToPixel: (p: { x: number; y: number }) => controller.planeToPixel(p),
      viewport: () => viewport.snapshot(),
      stats: () => viewport.resourceStats(),
    };
    return () => {
      controller.close();
      viewport.dispose();
      viewportRef.current = null;
      controllerRef.current = null;
      delete window.__sketchDev;
    };
  }, []);

  const ensureOpen = (): SketchController | null => {
    const controller = controllerRef.current;
    if (!controller) return null;
    if (!controller.isOpen && memoryHostRef.current) controller.open(memoryHostRef.current);
    setView(controller.view());
    return controller;
  };

  const pickTool = (info: ToolInfo) => {
    const controller = ensureOpen();
    controller?.current?.setMode(info.kind);
    setView(controller?.view() ?? null);
  };

  const switchPlane = (id: PlaneId) => {
    const controller = controllerRef.current;
    const old = memoryHostRef.current;
    if (!controller || !old) return;
    const snap = old.snapshot();
    const next = new MemorySketchHost(frameFromReferencePlane(id), { entities: snap.entities, constraints: snap.constraints });
    memoryHostRef.current = next;
    setPlane(id);
    controller.open(next);
    setView(controller.view());
  };

  const loadSample = () => {
    const controller = controllerRef.current;
    if (!controller) return;
    const frame = memoryHostRef.current?.snapshot().frame ?? frameFromReferencePlane(plane);
    const next = new MemorySketchHost(frame, { entities: SAMPLE_ENTITIES, constraints: SAMPLE_CONSTRAINTS });
    memoryHostRef.current = next;
    controller.open(next);
    setMessage('Sample loaded.');
    setView(controller.view());
  };

  const clearSketch = () => {
    const controller = controllerRef.current;
    if (!controller) return;
    const frame = memoryHostRef.current?.snapshot().frame ?? frameFromReferencePlane(plane);
    const next = new MemorySketchHost(frame);
    memoryHostRef.current = next;
    controller.open(next);
    setMessage('Sketch cleared.');
    setView(controller.view());
  };

  const showFixtureStates = () => {
    const host = memoryHostRef.current;
    if (!host) return;
    host.setFixtureStates(fixtureStates(host));
    setMessage('Fixture solver colours shown. No solver is connected.');
  };

  const toggleOpen = () => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (controller.isOpen) controller.close();
    else ensureOpen();
    setView(controller.view());
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Keys typed in a text box, or in a menu, never select a tool.
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.closest?.('[role="menu"]'))) return;
      const kind = toolForKey(e.key, e.shiftKey);
      if (kind && !controllerRef.current?.isOpen) ensureOpen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const mode = view?.mode ?? 'select';

  return (
    <div className="sk-dev" data-testid="sketch-dev">
      <header className="sk-dev-top">
        <span className="sk-dev-title">Sketch (dev only)</span>
        <span className="sk-dev-planes" role="group" aria-label="Sketch plane">
          {PLANES.map((p) => (
            <button
              key={p.id}
              type="button"
              className="sk-dev-btn"
              aria-pressed={plane === p.id}
              data-testid={`plane-${p.label.toLowerCase()}`}
              onClick={() => switchPlane(p.id)}
            >
              {p.label}
            </button>
          ))}
        </span>
        <button type="button" className="sk-dev-btn" data-testid="sketch-toggle" onClick={toggleOpen}>
          {view ? 'Close sketch' : 'Open sketch'}
        </button>
        <button type="button" className="sk-dev-btn" data-testid="sketch-sample" onClick={loadSample}>
          Load sample
        </button>
        <button type="button" className="sk-dev-btn" data-testid="sketch-clear" onClick={clearSketch}>
          Clear
        </button>
        <button type="button" className="sk-dev-btn" data-testid="sketch-fixture-states" onClick={showFixtureStates}>
          Show solver colours (fixture)
        </button>
        <button type="button" className="sk-dev-btn" data-testid="theme-toggle" onClick={() => workspaceStore.getState().toggleTheme()}>
          {theme === 'dark' ? 'Light theme' : 'Dark theme'}
        </button>
        {message ? (
          <span className="sk-dev-msg" role="status" data-testid="sketch-dev-message">
            {message}
          </span>
        ) : null}
      </header>
      <div className="sk-dev-toolbar-frame">
        <SketchToolbar
          mode={mode}
          onPick={pickTool}
          symbolsShown={symbolsShown}
          onToggleSymbols={(shown) => {
            setSymbolsShown(shown);
            controllerRef.current?.setSymbolsShown(shown);
          }}
        />
      </div>
      <section className="viewport sk-dev-viewport" aria-label="Sketch viewport">
        <div ref={hostRef} className="viewport-host" />
      </section>
      <SketchStatus view={view} />
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <SketchDevPage />
  </StrictMode>,
);

