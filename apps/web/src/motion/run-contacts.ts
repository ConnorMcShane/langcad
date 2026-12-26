// Asks the worker where the parts lie that rest on others. A new worker for each question; it ends when it has answered or is not needed.
import type { Contact } from '@cad/engine/resting';
import type { Mechanism } from '@cad/engine/moving';
import type { DisplayMesh } from '../viewport/display-mesh';
import type { ContactsReply, ContactsRequest } from './contacts.worker';
import { cornersOf } from './run-exploded';

export function runContacts(mechanism: Mechanism, meshes: readonly DisplayMesh[], done: (contacts: readonly Contact[]) => void): () => void {
  const worker = new Worker(new URL('./contacts.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<ContactsReply>) => {
    worker.terminate();
    done(event.data.contacts);
  };
  // Without an answer the parts stay as they are drawn, and all else still moves.
  worker.onerror = () => worker.terminate();
  const bodies = meshes.map((m) => ({ id: m.bodyId, corners: cornersOf(m) }));
  worker.postMessage({ mechanism, bodies } satisfies ContactsRequest, bodies.map((b) => b.corners.buffer as ArrayBuffer));
  return () => worker.terminate();
}
