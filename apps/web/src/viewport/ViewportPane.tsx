import { ProjectNotices } from '../projects/ui/ProjectDialogs';
import { dropFiles } from '../import/import-state';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useStore } from 'zustand';
import { MODEL_UNIT } from '@cad/config';
import { appCommands } from '../commands/app-commands';
import { commandById, type CommandId } from '../commands/commands';
import { holdKernelRequests, modelling, sketchSolver } from '../modelling/runtime';
import { partIsRebuilding } from '../modelling/part-rebuilding';
import { sketchMode } from '../sketch-mode';
import { SketchBox } from '../sketch-mode/SketchBox';
import { MotionBar } from '../motion/MotionBar';
import { motionStore, posesNow } from '../motion/motion-store';
import { keepPicture, watchLongBuilds } from './last-picture';
import { useLastPicture } from './use-last-picture';
import { PictureOverlay } from './PictureOverlay';
import { DrawingDialog } from '../drawing/DrawingDialog';
import { SavePartPanel } from '../library/SavePartPanel';
import { PrintCheckPanel } from '../print-check/PrintCheckPanel';
import { MeasureHint } from '../measure/MeasureHint';
import { describeSelection, type FilterKind } from '../model/selection';
import { useWorkspace, workspaceStore, type SectionSettings } from '../state/workspace-store';
import { Icon, type IconName } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { ViewCube } from './ViewCube';
import { GearsDialog } from '../features/dialogs/GearsDialog';
import { JointDialog } from '../features/dialogs/JointDialog';
import { FeatureDialog } from '../features/dialogs/FeatureDialog';
import { bodyCatalog } from './body-catalog';
import { boundsOf, volumeOf, type DisplayMesh } from './display-mesh';
import type { Vec3 } from './camera-math';
import { SceneViewport } from './scene-viewport';
import { sectionPlaneFor } from './section-settings';
import { attachViewport, detachViewport } from './viewport-registry';
import { attachRegionView } from './sketch-regions-view';
import { helixPoints } from '@cad/document';
import { attachPlaneView } from './reference-planes-view';
import { attachHelixView } from './helix-view';
import { attachThreadView, drawnThreadLines } from './thread-lines-view';
import { planeVisibility } from '../modelling/plane-visibility';
import { PlaneDialog } from '../features/dialogs/PlaneDialog';
import { offerListPick, openPlaneDialog } from '../features/dialogs/dialog-session';
import { attachPointView } from './sketch-points-view';
import { regionsStore } from '../sketch-regions';
import { pointPickStore } from '../sketch-points/point-pick';
import { shownMarkCount } from '../print-check/print-check-controller';

/** Developer hook for end-to-end tests. Exposed in development builds only. */
function installDebugHook(viewport: SceneViewport): () => void {
  const w = window as unknown as { __sketchStudio?: unknown };
  w.__sketchStudio = {
    viewport: () => viewport.snapshot(),
    /** The candidates of a pick at a canvas pixel: offset plane, origin plane and body depths, and the item picked. */
    pickDepths: (x: number, y: number) => viewport.pickDepths(x, y),
    /** Starts a camera turn by an azimuth step (radians), for the check of presses made during a turn. */
    turnCamera: (dAzimuth: number) => viewport.animateCameraTo({ ...viewport.orbit, azimuth: viewport.orbit.azimuth + dAzimuth }),
    /** The sketch plane the grid lies in (origin, x, y, normal), or null for the ground grid. */
    gridPlane: () => viewport.gridPlane(),
    project: (p: Vec3) => viewport.projectToCanvas(p),
    pickCanvas: (x: number, y: number) => viewport.pickAt(x, y),
    stats: () => viewport.resourceStats(),
    /** The drawn thread lines on the view: name, point count and whether the line is in the scene (P7-03b). */
    drawnThreads: () => drawnThreadLines(),
    workspace: () => workspaceStore.getState(),
    modelling: () => modelling.getState(),
    /** The sketch solver's counts and solve times in ms (the last and the slowest). */
    solver: () => sketchSolver.stats,
    /** Holds each kernel request this many ms, so a rebuild runs long enough to cancel (0 restores normal speed). */
    holdKernel: (ms: number) => holdKernelRequests(ms),
    /** The Check for 3D printing marks shown in the view, by kind (P7-05). */
    printMarks: () => shownMarkCount(),
    /** Where the joints put each body now, as rows of a matrix. */
    poses: () => Object.fromEntries(posesNow(motionStore.getState())),
    /** The bodies on screen: bounds and face keys, for checks of what the user sees. */
    bodies: () =>
      Object.fromEntries(
        Object.entries(bodyCatalog.getState().bodies).map(([id, m]) => [
          id,
          { bounds: boundsOf(m), volume: volumeOf(m), color: modelling.getState().looks.get(id)?.color ?? null, faceKeys: m.faces.map((f) => f.key ?? null) },
        ]),
      ),
  };
  return () => {
    delete w.__sketchStudio;
  };
}

function formatLength(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '–';
  return Number(value.toPrecision(3)).toString();
}

const FILTERS: { kind: FilterKind; command: CommandId; icon: IconName; label: string }[] = [
  { kind: 'body', command: 'selection.filter.body', icon: 'body', label: 'Bodies' },
  { kind: 'face', command: 'selection.filter.face', icon: 'face', label: 'Faces' },
  { kind: 'edge', command: 'selection.filter.edge', icon: 'edge', label: 'Edges' },
  { kind: 'vertex', command: 'selection.filter.vertex', icon: 'vertex', label: 'Vertices' },
];

/** The name of an offset plane in the model, for the status line. */
function planeNameOf(featureId: string): string | undefined {
  const f = modelling.store.getState().document.features.find((x) => x.id === featureId);
  return f?.kind === 'referencePlane' ? f.name : undefined;
}

/** The names the origin planes have in the feature list and the dialogs. */
const ORIGIN_PLANE_NAMES: Readonly<Record<string, string>> = { 'plane-xy': 'XY plane', 'plane-xz': 'XZ plane', 'plane-yz': 'YZ plane' };

export function ViewportPane() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<SceneViewport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gridSpacing, setGridSpacing] = useState(0);
  const projection = useWorkspace((s) => s.projection);
  const filter = useWorkspace((s) => s.selectionFilter);
  const section = useWorkspace((s) => s.section);
  const hover = useWorkspace((s) => s.hover);
  const selection = useWorkspace((s) => s.selection);
  const notice = useWorkspace((s) => s.notice);
  const featureDialog = useWorkspace((s) => s.featureDialog);
  const planeDialog = useWorkspace((s) => s.planeDialog);
  const jointDialog = useWorkspace((s) => s.jointDialog);
  const bodyNames = useStore(bodyCatalog, (s) => s.bodies);
  const hiddenBodies = useStore(workspaceStore, (s) => s.hiddenBodies);
  const hasBodies = Object.keys(bodyNames).length > 0;
  const featureCount = useStore(modelling.store, (s) => s.document.features.length);
  // Rebuilding until the run's bodies are on screen: the view tessellates them after the run has reported.
  const rebuilding = useStore(modelling.store, (s) => partIsRebuilding(s, hasBodies));
  const partMode = useWorkspace((s) => s.mode.kind === 'part');
  const lastPicture = useLastPicture(!hasBodies && partMode && rebuilding);
  const looks = useStore(modelling.store, (s) => s.looks);
  // A design that opens larger than the view is brought into it once. A part being drawn is left as the user looks at it.
  const building = useStore(modelling.store, (s) => s.busy);
  const wasEmpty = useRef(true);
  useEffect(() => {
    if (!hasBodies) wasEmpty.current = true;
    else if (viewport && !building && !rebuilding && wasEmpty.current) {
      wasEmpty.current = false;
      if (partMode && !featureDialog && !viewport.showsAll()) viewport.runCommand({ type: 'fit' });
    }
  }, [viewport, hasBodies, building, rebuilding, partMode, featureDialog]);
  useEffect(() => viewport?.setPartColours(new Map([...looks].flatMap(([id, l]) => (l.color ? [[id, l.color] as const] : [])))), [viewport, looks]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let vp: SceneViewport;
    try {
      vp = new SceneViewport(host, workspaceStore, bodyCatalog);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The viewport failed to start.');
      return;
    }
    attachViewport(vp);
    sketchMode.attach(vp, host);
    const canvas = host.querySelector('canvas');
    const detachRegions = canvas
      ? attachRegionView(vp, canvas, regionsStore, () => [...modelling.store.getState().helices].map(([id, curve]) => ({ id, points: helixPoints(curve) })))
      : () => undefined;
    const detachPlanes = canvas ? attachPlaneView(vp, canvas, modelling.store, planeVisibility, workspaceStore) : () => undefined;
    const detachHelices = attachHelixView(vp, modelling.store, workspaceStore);
    const detachPoints = canvas ? attachPointView(vp, canvas, pointPickStore, regionsStore) : () => undefined;
    const detachThreads = attachThreadView(vp, modelling.store, workspaceStore);
    // A double-click on an offset plane in the view edits it, as a double-click on its row in the tree does.
    const onPlaneDouble = (e: MouseEvent) => {
      if (!canvas) return;
      const r = canvas.getBoundingClientRect();
      const item = vp.pickAt(e.clientX - r.left, e.clientY - r.top);
      if (item?.kind === 'offsetPlane') openPlaneDialog({ mode: 'edit', featureId: item.featureId });
    };
    canvas?.addEventListener('dblclick', onPlaneDouble);
    // A dialog that is picking (a mirror's plane) takes a click on an offset plane through its list picker.
    vp.setPlaneClickHandler((featureId) => {
      // An origin plane is taken only by a dialog that takes planes; any other dialog says it wants a flat face.
      const dialog = workspaceStore.getState().featureDialog;
      const dialogKind = dialog?.mode === 'create' ? dialog.kind : modelling.store.getState().document.features.find((x) => x.id === dialog?.featureId)?.kind;
      if (ORIGIN_PLANE_NAMES[featureId] !== undefined && !(dialogKind === 'extrude' || dialogKind === 'split')) return false;
      const f = modelling.store.getState().document.features.find((x) => x.id === featureId);
      const r = offerListPick({ kind: 'plane', id: featureId, name: f?.name ?? ORIGIN_PLANE_NAMES[featureId] ?? 'Plane' });
      if (r === null) return false;
      if (r.message) workspaceStore.getState().showNotice(r.message);
      return true;
    });
    const unsubscribeGrid = vp.onGridSpacing(setGridSpacing);
    const stopPictures = watchLongBuilds(modelling.store, () => {
      if (workspaceStore.getState().mode.kind !== 'part') return;
      const program = modelling.programSource();
      vp.takePicture((image) => void keepPicture(program, image));
    });
    setViewport(vp);
    const removeDebugHook = import.meta.env.DEV ? installDebugHook(vp) : () => undefined;
    return () => {
      removeDebugHook();
      canvas?.removeEventListener('dblclick', onPlaneDouble);
      vp.setPlaneClickHandler(null);
      unsubscribeGrid();
      stopPictures();
      sketchMode.detach(vp);
      detachRegions();
      detachPlanes();
      detachHelices();
      detachPoints();
      detachThreads();
      detachViewport(vp);
      setViewport(null);
      vp.dispose();
    };
  }, []);

  // The viewport owns one section plane. The store holds the UI settings, and this effect keeps the two in step.
  useEffect(() => {
    viewport?.setSection(sectionPlaneFor(section));
  }, [viewport, section]);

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
  const selectionText0 = selection.length === 1 ? describeSelection(selection[0]!, (id) => id, planeNameOf) : null;
  // Hover says what is under the pointer; it is not repeated when it names the item already selected.
  const hoverRaw = hover ? describeSelection(hover, (id) => id, planeNameOf) : null;
  const hoverText = hoverRaw && hoverRaw !== selectionText0 ? hoverRaw : null;
  const selectionText =
    selection.length === 0 ? 'No selection' : selection.length === 1 ? describeSelection(selection[0]!, (id) => id, planeNameOf) : `${selection.length} selected`;
  const enabledFilters = Object.values(filter).filter(Boolean).length;

  return (
    <section
      className="viewport"
      aria-label="3D viewport"
      onDragOver={(e) => {
        // A file dragged over the view can be dropped here to import it (P7-04).
        if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        void dropFiles(e.dataTransfer.files);
      }}
    >
      <div ref={hostRef} className="viewport-host" />
      <SketchBox />
      <PrintCheckPanel />
      <SavePartPanel />
      <DrawingDialog bodies={bodyNames} hidden={hiddenBodies} />
      <MeasureHint />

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
        <ToolButton
          label={section.enabled ? 'Turn section view off' : 'Turn section view on'}
          shortcut="S"
          pressed={section.enabled}
          onActivate={run('view.section')}
          tipSide="right"
          testId="section-toggle"
        >
          <Icon name="section" />
        </ToolButton>
        <span className="toolbar-divider" aria-hidden="true" />
        <span className="view-filters" role="group" aria-label="What a click can select">
        {FILTERS.map((f) => {
          const on = filter[f.kind];
          const last = on && enabledFilters === 1;
          return (
            <ToolButton
              key={f.kind}
              label={`${on ? 'Stop selecting' : 'Select'} ${f.label.toLowerCase()}`}
              shortcut={commandById(appCommands, f.command).shortcut}
              pressed={on}
              disabled={last}
              onActivate={run(f.command)}
              tipSide="right"
              testId={`filter-${f.kind}`}
            >
              <Icon name={f.icon} />
            </ToolButton>
          );
        })}
        </span>
      </div>

      {featureDialog ? (
        <div className="dialog-box" data-testid="dialog-box">
          <FeatureDialog />
        </div>
      ) : null}
      {jointDialog ? (
        <div className="dialog-box" data-testid="dialog-box">
          {jointDialog.gears ? <GearsDialog /> : <JointDialog key={jointDialog.id ?? ''} state={jointDialog} />}
        </div>
      ) : null}
      {planeDialog ? (
        <div className="dialog-box" data-testid="plane-dialog-box">
          <PlaneDialog state={planeDialog} />
        </div>
      ) : null}

      <PictureOverlay />
      {lastPicture ? <img className="last-picture" src={lastPicture} alt="How this design looked last" draggable={false} data-testid="last-picture" /> : null}

      <ViewCube viewport={viewport} />

      {section.enabled ? <SectionCard section={section} bodies={bodyNames} /> : null}

      <div className="viewport-foot">
        {hasBodies || !partMode ? null : rebuilding ? (
          <div className="viewport-empty" aria-live="polite" data-testid="viewport-rebuilding">
            <p className="viewport-empty-title">Rebuilding the part</p>
            <p className="muted">{lastPicture ? 'This is its last picture. You can work on it when it is built.' : 'The saved features are being built again. The model appears when they are done.'}</p>
          </div>
        ) : (
          <div className="viewport-empty" aria-live="polite" data-testid="viewport-empty">
            <p className="viewport-empty-title">Empty part</p>
            <p className="muted">
              {featureCount === 0
                ? 'Nothing is modelled yet. Choose Sketch in the toolbar and pick a plane to start. The Sample part button in the feature list loads an example.'
                : 'Nothing is modelled yet. Choose Extrude or Revolve in the toolbar to make a solid from a sketch.'}
            </p>
          </div>
        )}
        <MotionBar viewport={viewport} shown={partMode && hasBodies && !featureDialog && !planeDialog && !jointDialog} bodies={bodyNames} hidden={hiddenBodies} />
        <ProjectNotices />
      </div>

      <div className="viewport-status">
        <span>Units: {MODEL_UNIT}</span>
        <span className="viewport-status-mid" data-testid="pick-status" aria-live="polite">
          {notice ? <span className="viewport-notice" data-testid="viewport-notice" role="status">{notice}</span> : null}
          {hoverText ? <span>Hover: {hoverText}</span> : null}
          <span>{selectionText}</span>
          {/* Said only when something cannot be clicked, because that is when it surprises. */}
          {enabledFilters < FILTERS.length ? (
            <span className="viewport-filter-note">Can select: {FILTERS.filter((f) => filter[f.kind]).map((f) => f.label.toLowerCase()).join(', ')}</span>
          ) : null}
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

/** Section controls: axis, flip, offset and close. The offset range follows the bodies' bounds. */
function SectionCard({ section, bodies }: { section: SectionSettings; bodies: Readonly<Record<string, DisplayMesh>> }) {
  const range = useMemo(() => offsetRange(bodies, section.axis), [bodies, section.axis]);
  const onOffset = (e: ChangeEvent<HTMLInputElement>) => {
    workspaceStore.getState().setSection({ offset: Number(e.target.value) });
  };
  const axes: SectionSettings['axis'][] = ['x', 'y', 'z'];
  return (
    <div className="section-card" role="group" aria-label="Section view" data-testid="section-card">
      <span className="section-title">Section</span>
      <div className="segmented" role="radiogroup" aria-label="Section axis">
        {axes.map((axis) => (
          <button
            key={axis}
            type="button"
            role="radio"
            aria-checked={section.axis === axis}
            className={section.axis === axis ? 'is-on' : ''}
            onClick={() => workspaceStore.getState().setSection({ axis, offset: 0 })}
          >
            {axis.toUpperCase()}
          </button>
        ))}
      </div>
      <ToolButton
        label={section.flipped ? 'Keep the other side' : 'Flip the kept side'}
        pressed={section.flipped}
        onActivate={() => workspaceStore.getState().setSection({ flipped: !section.flipped })}
        tipSide="below"
        testId="section-flip"
      >
        <Icon name="flip" />
      </ToolButton>
      <input
        type="range"
        className="section-slider"
        aria-label={`Section offset along ${section.axis.toUpperCase()}`}
        min={range.min}
        max={range.max}
        step={0.1}
        value={Math.min(range.max, Math.max(range.min, section.offset))}
        onChange={onOffset}
        data-testid="section-offset"
      />
      <span className="section-value" data-testid="section-value">
        {section.offset.toFixed(1)} {MODEL_UNIT}
      </span>
      <ToolButton
        label="Turn section view off"
        shortcut="S"
        onActivate={() => workspaceStore.getState().setSection({ enabled: false })}
        tipSide="below"
        testId="section-close"
      >
        <Icon name="close" />
      </ToolButton>
    </div>
  );
}

/** Range of section offsets along an axis: the bodies' extent, padded by one unit, or ±50 with no bodies. */
export function offsetRange(
  bodies: Readonly<Record<string, DisplayMesh>>,
  axis: SectionSettings['axis'],
): { min: number; max: number } {
  const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  let min = Infinity;
  let max = -Infinity;
  for (const mesh of Object.values(bodies)) {
    const b = boundsOf(mesh);
    if (!b) continue;
    min = Math.min(min, b.min[k]!);
    max = Math.max(max, b.max[k]!);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: -50, max: 50 };
  return { min: Math.floor(min) - 1, max: Math.ceil(max) + 1 };
}
