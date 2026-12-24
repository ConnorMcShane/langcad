// Makes the drawings off the main thread: one sheet for each part.
import { drawingsPage, drawPart, type DrawnPart } from '@cad/engine/drawing';

export interface DrawingInput {
  readonly title: string;
  readonly parts: readonly DrawnPart[];
}

export type DrawingReply = { readonly html: string } | { readonly failed: string };

self.onmessage = (event: MessageEvent<DrawingInput>) => {
  const { title, parts } = event.data;
  let reply: DrawingReply;
  try {
    const sheets = parts.flatMap((p) => drawPart(p, title) ?? []);
    reply = sheets.length > 0 ? { html: drawingsPage(title, sheets) } : { failed: 'no part has a shape to draw.' };
  } catch (e) {
    reply = { failed: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(reply);
};
