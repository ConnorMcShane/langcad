// The app's modelling controller, created once. It wires the kernel worker (through KernelGeometry, under a supervisor
// that can stop it), the sketch solver worker (through SketchSolverAdapter) and the viewport's body catalog. Each worker
// starts with its first use, not at page load, so an empty document costs nothing.

import { KernelClient, type ImportFormat, type ImportInspection } from '@cad/kernel';
import { Regenerator } from '@cad/document';
import { createBrowserSolverEndpoint, createSolverClient } from '@cad/solver';
import { bodyCatalog } from '../viewport/body-catalog';
import { buildProgram, KernelGeometry, SKETCH_SOLVE_LIMIT_MS, SketchSolverAdapter, type Built } from '@cad/engine';
import { KernelSupervisor, type RealWorker } from './kernel-supervisor';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import type { ImportBlobStore } from './import-blobs';
import { followProgram } from '../state/hidden-by-program';
import { workspaceStore } from '../state/workspace-store';

/** The sketch solver of the running app. Its worker starts with the first sketch solve. */
export const sketchSolver = new SketchSolverAdapter(createSolverClient(createBrowserSolverEndpoint, { timeoutMs: SKETCH_SOLVE_LIMIT_MS }));

const supervisor = new KernelSupervisor(
  () => new Worker(new URL('./kernel-worker-entry.ts', import.meta.url), { type: 'module' }) as unknown as RealWorker,
);

/** Development hook: holds each kernel request for this many milliseconds (0 for normal operation). */
export function holdKernelRequests(ms: number): void {
  supervisor.delayMs = ms;
}

/** The project layer's file store, once it is open. Until then an import is refused in words. */
let blobBackend: ImportBlobStore | null = null;

/** Called by the project layer with its file store. Null detaches it (for example when the project closes). */
export function attachImportBlobStore(store: ImportBlobStore | null): void {
  blobBackend = store;
}

const importBlobs: ImportBlobStore = {
  store: async (bytes) => {
    if (!blobBackend) throw new Error('The project file store is not open yet.');
    return blobBackend.store(bytes);
  },
  read: async (sha256) => blobBackend?.read(sha256),
};

/** Keeps a file in the same store: the shape of a part for the user's own library. Gives its SHA-256. */
export const keepFile = (bytes: Uint8Array): Promise<string> => importBlobs.store(bytes);
export const readKept = (sha256: string): Promise<Uint8Array | undefined> => importBlobs.read(sha256);

/** Reads an import's header without building it (the 3MF units, for one). Set when the kernel client exists. */
let inspector: ((format: ImportFormat, bytes: Uint8Array) => Promise<ImportInspection>) | null = null;

export function inspectImportFile(format: ImportFormat, bytes: Uint8Array): Promise<ImportInspection> {
  if (!inspector) return Promise.reject(new Error('The kernel is not started yet.'));
  return inspector(format, bytes);
}

export function createAppModelling(): ModellingController {
  let controller: ModellingController | null = null;
  const client = new KernelClient({
    createWorker: supervisor.start,
    onCrash: () => controller?.reportKernelCrash(),
  });
  const geometry = new KernelGeometry(client);
  inspector = (format, bytes) => geometry.client.inspectImport(format, bytes);
  controller = createModellingController({
    kernel: geometry,
    solver: sketchSolver,
    catalog: bodyCatalog,
    restartKernel: (reason) => supervisor.restart(reason),
    blobs: importBlobs,
    importProgress: (listener) => geometry.subscribeImportProgress(listener),
  });
  return controller;
}

/** The modelling controller of the running app. */
export const modelling: ModellingController = createAppModelling();
followProgram(modelling.store, workspaceStore);

/** How long the assistant's own kernel stays loaded after its last build. */
const BENCH_IDLE_MS = 60_000;

let bench: { kernel: KernelGeometry; regenerator: Regenerator; dispose(): Promise<void> } | null = null;
let benchTimer: ReturnType<typeof setTimeout> | undefined;
let benchQueue: Promise<unknown> = Promise.resolve();

function openBench() {
  const kernel = new KernelGeometry(new KernelClient({ createWorker: () => new Worker(new URL('./kernel-worker-entry.ts', import.meta.url), { type: 'module' }) as unknown as import('@cad/kernel').WorkerLike }));
  const client = createSolverClient(createBrowserSolverEndpoint, { timeoutMs: SKETCH_SOLVE_LIMIT_MS });
  const regenerator = new Regenerator({ kernel, solver: new SketchSolverAdapter(client), blobs: (sha256) => importBlobs.read(sha256) });
  return {
    kernel,
    regenerator,
    async dispose() {
      await regenerator.dispose();
      await kernel.dispose();
      client.dispose();
    },
  };
}

/**
 * Builds a program beside the open model, for the assistant (ADR-019): its own kernel and solver workers, so a draft never
 * touches, delays or replaces what the person has on screen. The workers start with the first build and stop when idle.
 */
export function buildDraft(source: string): Promise<Built> {
  const job = benchQueue.then(async () => {
    clearTimeout(benchTimer);
    bench ??= openBench();
    const current = bench;
    try {
      return await buildProgram(current, source);
    } catch (err) {
      // A kernel that crashed is replaced, so the next draft starts clean.
      bench = null;
      void current.dispose().catch(() => undefined);
      throw err;
    } finally {
      benchTimer = setTimeout(() => {
        const idle = bench;
        bench = null;
        void idle?.dispose().catch(() => undefined);
      }, BENCH_IDLE_MS);
    }
  });
  benchQueue = job.catch(() => undefined);
  return job;
}
