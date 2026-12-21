// The app's modelling controller, created once. It wires the kernel worker (through KernelGeometry, under a supervisor
// that can stop it), the sketch solver worker (through SketchSolverAdapter) and the viewport's body catalog. Each worker
// starts with its first use, not at page load, so an empty document costs nothing.

import { KernelClient, type ImportFormat, type ImportInspection } from '@cad/kernel';
import { compileProgram, type CadGeometryProgram, type CompiledGeometryProgram } from '@cad/geometry-ir';
import { createBrowserSolverEndpoint, createSolverClient } from '@cad/solver';
import { bodyCatalog } from '../viewport/body-catalog';
import { KernelGeometry } from './kernel-adapter';
import { KernelSupervisor, type RealWorker } from './kernel-supervisor';
import { createModellingController, type ModellingController } from './modelling-controller';
import type { ImportBlobStore } from './import-blobs';
import { SKETCH_SOLVE_LIMIT_MS, SketchSolverAdapter } from './sketch-solver-adapter';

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

/** Separate, opt-in IR preview worker. It cannot mutate the native document or its modelling worker. */
export async function compileIrPreview(program: CadGeometryProgram): Promise<CompiledGeometryProgram> {
  const client = new KernelClient({ createWorker: () => new Worker(new URL('./kernel-worker-entry.ts', import.meta.url), { type: 'module' }) as unknown as import('@cad/kernel').WorkerLike });
  try {
    const compiled = await compileProgram(program, client);
    const dispose = compiled.dispose;
    return { ...compiled, dispose: async () => { await dispose(); await client.dispose(); } };
  } catch (error) { await client.dispose(); throw error; }
}
