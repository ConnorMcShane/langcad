// Works out how the parts come apart, off the main thread: it samples every pair of parts along three axes.
import { Solid } from '@cad/engine/solid';
import { takeApart, type FitStep, type PartHint } from '@cad/engine/exploded';

export interface ApartRequest {
  readonly bodies: readonly { readonly id: string; readonly corners: Float64Array }[];
  readonly hints: ReadonlyMap<string, PartHint>;
}
export type ApartReply = { readonly steps: readonly FitStep[] } | { readonly failed: string };

self.onmessage = (event: MessageEvent<ApartRequest>) => {
  let reply: ApartReply;
  try {
    reply = { steps: takeApart(new Map(event.data.bodies.map((b) => [b.id, new Solid(b.corners)])), event.data.hints) };
  } catch (e) {
    reply = { failed: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(reply);
};
