// Measures where parts lie that rest on a cam, off the main thread: it compares the two shapes for every small step of a turn.
import { withContacts, type Contact } from '@cad/engine/resting';
import type { Mechanism } from '@cad/engine/moving';
import { Solid } from '@cad/engine/solid';

export interface ContactsRequest {
  readonly mechanism: Mechanism;
  readonly bodies: readonly { readonly id: string; readonly corners: Float64Array }[];
}
export interface ContactsReply {
  readonly contacts: readonly Contact[];
}

self.onmessage = (event: MessageEvent<ContactsRequest>) => {
  const { mechanism, bodies } = event.data;
  self.postMessage({ contacts: withContacts(mechanism, new Map(bodies.map((b) => [b.id, new Solid(b.corners)]))).contacts ?? [] } satisfies ContactsReply);
};
