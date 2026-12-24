// Asks the worker how the shown parts come apart. A new worker for each question; it ends when it has answered or is not needed.
import type { FitStep, PartHint } from '@cad/engine/exploded';
import type { DisplayMesh } from '../viewport/display-mesh';
import type { ApartReply, ApartRequest } from './exploded.worker';

/** Nine numbers for each triangle, as the sampler reads them. */
export function cornersOf(mesh: Pick<DisplayMesh, 'positions' | 'indices'>): Float64Array {
  const out = new Float64Array(mesh.indices.length * 3);
  mesh.indices.forEach((v, i) => {
    for (let k = 0; k < 3; k++) out[i * 3 + k] = mesh.positions[v * 3 + k]!;
  });
  return out;
}

export function runExploded(meshes: readonly DisplayMesh[], hints: ReadonlyMap<string, PartHint>, done: (steps: readonly FitStep[]) => void, failed: (why: string) => void): () => void {
  const worker = new Worker(new URL('./exploded.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<ApartReply>) => {
    worker.terminate();
    if ('steps' in event.data) done(event.data.steps);
    else failed(event.data.failed);
  };
  worker.onerror = (event) => {
    worker.terminate();
    failed(event.message || 'the worker stopped');
  };
  const bodies = meshes.map((m) => ({ id: m.bodyId, corners: cornersOf(m) }));
  worker.postMessage({ bodies, hints } satisfies ApartRequest, bodies.map((b) => b.corners.buffer as ArrayBuffer));
  return () => worker.terminate();
}
