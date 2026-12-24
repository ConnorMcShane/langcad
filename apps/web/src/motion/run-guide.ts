// Asks the worker for the assembly guide of the parts that are shown.
import type { TessellatedBody } from '@cad/document';
import type { GuideInput } from '@cad/engine/assembly-guide';
import type { DisplayMesh } from '../viewport/display-mesh';
import type { GuideReply } from './guide.worker';

/** The body as the renderer reads it: one run of triangles, and each edge as its points. */
export function drawnBody(mesh: Pick<DisplayMesh, 'positions' | 'normals' | 'indices' | 'edgePoints' | 'edges'>): TessellatedBody {
  return {
    faces: [{ positions: mesh.positions, normals: mesh.normals, indices: mesh.indices }],
    edges: mesh.edges.map((e) => ({ points: mesh.edgePoints.slice(e.firstPoint * 3, (e.firstPoint + e.pointCount) * 3) })),
    vertices: [],
  } as unknown as TessellatedBody;
}

export function runGuide(input: GuideInput, done: (html: string) => void, failed: (why: string) => void): () => void {
  const worker = new Worker(new URL('./guide.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<GuideReply>) => {
    worker.terminate();
    if ('html' in event.data) done(event.data.html);
    else failed(event.data.failed);
  };
  worker.onerror = (event) => {
    worker.terminate();
    failed(event.message || 'the worker stopped');
  };
  worker.postMessage(input);
  return () => worker.terminate();
}
