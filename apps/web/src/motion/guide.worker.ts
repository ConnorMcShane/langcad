// Draws the assembly guide off the main thread: a picture for each step.
import { assemblyGuide, type GuideInput } from '@cad/engine/assembly-guide';

export type GuideReply = { readonly html: string } | { readonly failed: string };

self.onmessage = async (event: MessageEvent<GuideInput>) => {
  let reply: GuideReply;
  try {
    reply = { html: await assemblyGuide(event.data) };
  } catch (e) {
    reply = { failed: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(reply);
};
