// The modelling controller: the app-level owner of the document, the kernel and the viewport's bodies.
// It is plain TypeScript with no React, so the UI, the AI assistant and the tests all use the same calls.
//
// What it owns:
//   - the DocumentStore: one undo step per edit, incremental regeneration, supersession;
//   - the kernel, injected by the caller (KernelGeometry over the worker in the app);
//   - tessellation: each body the last valid run shows is tessellated in the worker, and its display mesh is
//     published to the body catalog the viewport reads. A body is replaced only when its new mesh is ready, so
//     the last valid model stays on screen while a change is computed.
//
// What it guarantees:
//   - a result from a superseded run is dropped: its body state is no longer wanted, so its tessellation is ignored;
//   - a feature that fails leaves the last valid bodies published, and the feature's state and the error are reported;
//   - a body that leaves the model is removed from the catalog, which frees its viewport resources;
//   - keys come from the document (display/keys.ts), so the viewport can follow a selection across a regeneration.
//
// Public interface (the feature tree and sketch missions build on it):
//   store                          read-only Zustand store of ModellingState (subscribe with useStore)
//   getState()                     the current ModellingState
//   edit(label, change, origin?)   one undoable edit: change returns the next document. Resolves once shown.
//   setParameter(name, expr)       edits one parameter's expression, for example '25 mm'
//   setLengthParameter(name, text) parses typed text ('1 in', '2.5 cm', '25') to mm, range-checks, then sets it
//   loadSample()                   the block with hole and fillet, into an empty document. One undo step.
//   undo() / redo()                one step back or forward. Resolves once shown.
//   topoRef(bodyId, kind, index)   a topology reference to a face or edge of a shown body, or undefined
//   settled()                      resolves when no edit, regeneration or tessellation is in flight
//   reportKernelCrash()            called when the kernel worker was replaced (counted in the state)
//   dispose()                      removes the bodies, releases the tokens and stops the worker

import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  BodyRevisions,
  DocumentStore,
  EditError,
  blockWithHolePart,
  displayKeysOf,
  emptyDocument,
  isKernelFailure,
  topoRefTo,
  type BodyState,
  type FeatureState,
  type GeometryKernel,
  type Id,
  type ModelDocument,
  type RegenRun,
  type SketchSolver,
  type StoreEvent,
  type TessellationQuality,
  type TopoRef,
  type TransactionOrigin,
} from '@cad/document';
import type { BodyCatalogStore } from '../viewport/body-catalog';
import { buildDisplayMesh } from './display-mesh-builder';
import { formatMm, parseLengthMm } from './length-input';

/** A problem the user should see. `featureId` names the feature when the problem belongs to one. */
export interface ModellingError {
  readonly source: 'feature' | 'edit' | 'tessellation' | 'input';
  readonly code: string;
  readonly message: string;
  /** What most likely caused it, from the kernel or the feature layer. Shown with the message. */
  readonly likelyCause?: string;
  readonly featureId?: Id;
}

/** A body the viewport shows: its revision and how many keyed positions it has. */
export interface PublishedBody {
  readonly revision: number;
  readonly faces: number;
  readonly edges: number;
  readonly vertices: number;
}

export interface ModellingState {
  /** The document as edited so far, including changes the last run has not shown yet. */
  readonly document: ModelDocument;
  /** Rises on every document change (edit, undo, redo). */
  readonly revision: number;
  /** True while an edit, a regeneration or a tessellation is in flight. */
  readonly busy: boolean;
  /** 'empty': no features. 'ok': every feature built. 'failed': a feature failed; the last valid bodies stay shown. */
  readonly status: 'empty' | 'ok' | 'failed';
  /** The state of each feature in the latest run. Empty before the first run. */
  readonly features: Readonly<Record<Id, FeatureState>>;
  /** The first problem in document order, or null. */
  readonly error: ModellingError | null;
  /** The bodies the viewport shows, by body id. */
  readonly bodies: Readonly<Record<Id, PublishedBody>>;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** How many times the kernel worker was replaced in this session. */
  readonly kernelRestarts: number;
}

export interface ModellingOptions {
  readonly kernel: GeometryKernel;
  readonly solver: SketchSolver;
  readonly catalog: BodyCatalogStore;
  readonly document?: ModelDocument;
  /** Feature results the store keeps for reuse. Older ones are evicted and their tokens freed. Default: the store's. */
  readonly cacheLimit?: number;
  /** Tessellation quality for a body. Default: see defaultQuality. */
  readonly quality?: (bounds: BodyState['bounds']) => TessellationQuality;
}

export interface ModellingController {
  readonly store: StoreApi<ModellingState>;
  getState(): ModellingState;
  edit(label: string, change: (doc: ModelDocument) => ModelDocument, origin?: TransactionOrigin): Promise<boolean>;
  setParameter(name: string, expr: string): Promise<boolean>;
  /** Sets a length parameter from text the user typed: parsed, converted to mm and range-checked. Refusals change nothing. */
  setLengthParameter(name: string, text: string): Promise<boolean>;
  loadSample(): Promise<boolean>;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  topoRef(bodyId: Id, kind: 'face' | 'edge', index: number): TopoRef | undefined;
  settled(): Promise<void>;
  reportKernelCrash(): void;
  dispose(): Promise<void>;
}

/** Chordal tolerance 0.05 % of the body's diagonal, and never below 5 µm. Angular deflection 0.35 rad. */
export function defaultQuality(bounds: BodyState['bounds']): TessellationQuality {
  const d = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
  return { linear: Math.max(0.005, d * 0.0005), angular: 0.35 };
}

/** A body on screen: the state it was built from, its revision and its key counts. */
interface Shown {
  readonly state: BodyState;
  readonly body: PublishedBody;
}

export function createModellingController(options: ModellingOptions): ModellingController {
  const { kernel, solver, catalog } = options;
  const quality = options.quality ?? defaultQuality;
  const revisions = new BodyRevisions();
  const store = new DocumentStore({
    kernel,
    solver,
    document: options.document ?? emptyDocument(),
    ...(options.cacheLimit !== undefined ? { cacheLimit: options.cacheLimit } : {}),
  });

  /** The bodies the last fully valid run shows, by id. A tessellation is kept only while its state is here. */
  let wanted = new Map<Id, BodyState>();
  /** Bodies on screen. */
  const shown = new Map<Id, Shown>();
  /** Tessellations in progress, by body id, each for one state. */
  const inFlight = new Map<Id, BodyState>();
  /** Edits, undo and redo in progress. They run regenerations, so they count as busy. */
  let busyCalls = 0;
  let kernelRestarts = 0;
  let disposed = false;
  let waiters: (() => void)[] = [];

  const first = store.document;
  const ctl = createStore<ModellingState>()(() => ({
    document: first,
    revision: store.revision,
    busy: false,
    status: first.features.length === 0 ? 'empty' : 'ok',
    features: {},
    error: null,
    bodies: {},
    canUndo: false,
    canRedo: false,
    kernelRestarts: 0,
  }));
  const patch = (p: Partial<ModellingState>) => ctl.setState(p);

  const refreshBusy = () => {
    const busy = busyCalls > 0 || inFlight.size > 0;
    if (ctl.getState().busy !== busy) patch({ busy });
    if (!busy && waiters.length > 0) {
      const ready = waiters;
      waiters = [];
      for (const resolve of ready) resolve();
    }
  };

  const publishBodies = () => {
    const bodies: Record<Id, PublishedBody> = {};
    for (const [id, s] of shown) bodies[id] = s.body;
    patch({ bodies });
  };

  /** The first problem in document order. A blocked feature is a consequence of another, so it is not reported. */
  const firstError = (run: RegenRun): ModellingError | null => {
    for (const f of store.document.features) {
      const s = run.current.features.get(f.id);
      if (!s) continue;
      switch (s.state) {
        case 'error':
          return {
            source: 'feature',
            code: s.kernelCode ?? s.code,
            message: `${f.name}: ${s.message}`,
            ...(s.likelyCause ? { likelyCause: s.likelyCause } : {}),
            featureId: f.id,
          };
        case 'referenceIssue':
          return { source: 'feature', code: 'REFERENCE_ISSUE', message: `${f.name}: ${s.issues.length} reference(s) lost or ambiguous`, featureId: f.id };
        case 'unsupported':
          return { source: 'feature', code: 'UNSUPPORTED', message: `${f.name}: ${s.kind} is not supported yet`, featureId: f.id };
        case 'cycle':
          return { source: 'feature', code: 'CYCLE', message: `${f.name}: part of a dependency cycle`, featureId: f.id };
        default:
          break;
      }
    }
    return null;
  };

  const removeBody = (id: Id) => {
    catalog.getState().removeBody(id);
    shown.delete(id);
    revisions.forget(id);
  };

  const tessellateAndPublish = async (id: Id, state: BodyState): Promise<void> => {
    inFlight.set(id, state);
    refreshBusy();
    try {
      const q = quality(state.bounds);
      const tess = await kernel.tessellate(state.token, q);
      // Superseded: the body is no longer wanted in this state. The result is dropped without a trace.
      if (disposed || wanted.get(id) !== state) return;
      const revision = revisions.revisionOf(id, state);
      const keys = displayKeysOf(state, tess, revision);
      const mesh = buildDisplayMesh({ bodyId: id, chordTolerance: q.linear, tessellation: tess, keys, tracked: state.tracked });
      const problems = catalog.getState().putBody(mesh);
      if (problems.length > 0) {
        patch({ error: { source: 'tessellation', code: 'MESH_INVALID', message: problems[0]! } });
        return;
      }
      shown.set(id, {
        state,
        body: { revision, faces: keys.faces.length, edges: keys.edges.length, vertices: keys.vertices.length },
      });
      publishBodies();
    } catch (err) {
      if (disposed || wanted.get(id) !== state) return;
      const code = isKernelFailure(err) ? err.code : 'INTERNAL';
      patch({ error: { source: 'tessellation', code, message: err instanceof Error ? err.message : String(err) } });
    } finally {
      if (inFlight.get(id) === state) inFlight.delete(id);
      refreshBusy();
    }
  };

  /** Shows the bodies of a run: removes the ones that left, and tessellates the ones whose state is new. */
  const applyRun = (run: RegenRun) => {
    const features: Record<Id, FeatureState> = {};
    for (const [id, s] of run.current.features) features[id] = s;
    const status = store.document.features.length === 0 ? 'empty' : run.current.status === 'ok' ? 'ok' : 'failed';
    patch({ features, status, error: firstError(run) });

    // The viewport shows the last fully valid run. The current run may be newer, and failing.
    wanted = new Map(run.viewport?.bodies ?? []);
    for (const id of [...shown.keys()]) if (!wanted.has(id)) removeBody(id);
    for (const [id, state] of wanted) {
      if (shown.get(id)?.state === state) continue;
      if (inFlight.get(id) === state) continue;
      void tessellateAndPublish(id, state);
    }
    publishBodies();
    refreshBusy();
  };

  const unsubscribe = store.subscribe((event: StoreEvent) => {
    if (disposed) return;
    if (event.type === 'document') {
      patch({ document: store.document, revision: store.revision, canUndo: store.canUndo, canRedo: store.canRedo });
      return;
    }
    // Only the result of the latest revision is shown. The store already drops superseded runs; this keeps the
    // rule local, so it holds whatever the store does.
    if (event.type === 'result' && event.revision === store.revision) applyRun(event.run);
  });

  /** Runs one store call as busy, and reports its failure in the state instead of throwing. */
  const call = async (work: () => Promise<unknown>): Promise<boolean> => {
    busyCalls++;
    refreshBusy();
    try {
      await work();
      return true;
    } catch (err) {
      const code = err instanceof EditError ? err.code : isKernelFailure(err) ? err.code : 'INTERNAL';
      const cause = isKernelFailure(err) ? (err as { likelyCause?: unknown }).likelyCause : undefined;
      patch({
        error: {
          source: 'edit',
          code,
          message: err instanceof Error ? err.message : String(err),
          ...(typeof cause === 'string' ? { likelyCause: cause } : {}),
        },
      });
      return false;
    } finally {
      busyCalls--;
      refreshBusy();
    }
  };

  const settled = async (): Promise<void> => {
    while (ctl.getState().busy) await new Promise<void>((resolve) => waiters.push(resolve));
  };

  const controller: ModellingController = {
    store: ctl,
    getState: () => ctl.getState(),

    async edit(label, change, origin = 'user') {
      if (disposed) return false;
      const ok = await call(() => store.apply(label, origin, change));
      await settled();
      return ok;
    },

    async setLengthParameter(name, text) {
      const parsed = parseLengthMm(text);
      if (!parsed.ok) {
        // Refused before any edit: the document is unchanged, and the message says what to type instead.
        patch({ error: { source: 'input', code: 'INVALID_LENGTH', message: parsed.message } });
        return false;
      }
      return controller.setParameter(name, `${formatMm(parsed.mm)} mm`);
    },

    async setParameter(name, expr) {
      return controller.edit(`Set ${name}`, (doc) => {
        const p = doc.parameters.find((x) => x.name === name);
        if (!p) throw new EditError('NO_SUCH_PARAMETER', `no parameter named ${name}`);
        return { ...doc, parameters: doc.parameters.map((x) => (x.id === p.id ? { ...x, expr } : x)) };
      });
    },

    async loadSample() {
      if (store.document.features.length > 0) {
        patch({ error: { source: 'edit', code: 'NOT_EMPTY', message: 'the sample part loads into an empty document' } });
        return false;
      }
      return controller.edit('Sample part', (doc) => blockWithHolePart(doc));
    },

    async undo() {
      if (disposed || !store.canUndo) return false;
      const ok = await call(() => store.undo());
      await settled();
      return ok;
    },

    async redo() {
      if (disposed || !store.canRedo) return false;
      const ok = await call(() => store.redo());
      await settled();
      return ok;
    },

    topoRef(bodyId, kind, index) {
      const state = wanted.get(bodyId);
      return state ? topoRefTo(state.tracked, kind, index) : undefined;
    },

    settled,

    reportKernelCrash() {
      kernelRestarts++;
      patch({ kernelRestarts });
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      for (const id of [...shown.keys()]) removeBody(id);
      wanted = new Map();
      await store.dispose();
      await kernel.dispose();
      refreshBusy();
    },
  };
  return controller;
}
