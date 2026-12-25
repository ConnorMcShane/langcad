// Where the GLB and OBJ writers run. The files themselves are tested in packages/engine/tests/files.
import { describe, expect, it } from 'vitest';
import { readGlb } from '@cad/engine/files/testing';
import type { MeshFormatRequest } from '@cad/engine/files/writers';
import { MeshFormatCancelled, runMeshFormatInWorker } from './run-mesh-format';

const triangle: MeshFormatRequest['parts'][number] = { name: 'Triangle', positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) };

describe('the runner of the GLB and OBJ writers', () => {
  it('the in-place runner (no Worker in tests) writes the file, and an aborted signal refuses before any work', async () => {
    const bytes = await runMeshFormatInWorker({ format: 'glb', parts: [triangle], generator: 'app', title: 't' });
    expect(readGlb(bytes).parts.length).toBe(1);
    const controller = new AbortController();
    controller.abort();
    await expect(runMeshFormatInWorker({ format: 'obj', parts: [triangle], generator: 'app', title: 't' }, controller.signal)).rejects.toBeInstanceOf(MeshFormatCancelled);
  });
});
